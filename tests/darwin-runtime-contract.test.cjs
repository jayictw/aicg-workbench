'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test');
const fs=require('node:fs'),path=require('node:path');
const {machoSupports}=require('../desktop/macos-binaries.cjs');
const {configureTools,resolveMediaTool}=require('../desktop/macos-media-tools.cjs');
const {inspectBundle}=require('../tools/macos-app-layout.cjs');
const ARM=0x0100000c,INTEL=0x01000007;
const thin=(cpu,platform=1)=>{
 const b=Buffer.alloc(56);
 b.writeUInt32LE(0xfeedfacf,0);b.writeUInt32LE(cpu,4);b.writeUInt32LE(2,12);
 b.writeUInt32LE(1,16);b.writeUInt32LE(24,20);
 b.writeUInt32LE(0x32,32);b.writeUInt32LE(24,36);b.writeUInt32LE(platform,40);
 return b;
};
function universal(){
 const b=Buffer.alloc(160);b.writeUInt32BE(0xcafebabe,0);b.writeUInt32BE(2,4);
 for(const [row,offset,cpu] of [[8,48,ARM],[28,104,INTEL]]){b.writeUInt32BE(cpu,row);b.writeUInt32BE(offset,row+8);b.writeUInt32BE(56,row+12);thin(cpu).copy(b,offset);}
 return b;
}
const makeDir=()=>fs.mkdtempSync(path.join(process.cwd(),'mac-runtime-contract-'));
const file=(p,b)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,b,{mode:0o755});return p;};
test('Mach-O contract distinguishes thin arm64, thin Intel, universal, foreign and malformed binaries',()=>{
 assert.equal(machoSupports(thin(ARM),'arm64'),true);
 assert.equal(machoSupports(thin(ARM),'x64'),false);
 assert.equal(machoSupports(thin(ARM,2),'arm64'),false); // iOS uses the same CPU but is a different platform
 assert.equal(machoSupports(thin(INTEL),'x64'),true);
 assert.equal(machoSupports(thin(INTEL),'arm64'),false);
 assert.equal(machoSupports(universal(),'arm64'),true);
 assert.equal(machoSupports(universal(),'x64'),true);
 assert.equal(machoSupports(universal().subarray(0,100),'x64'),false);
 const wrong=universal();wrong.writeUInt32LE(INTEL,52);assert.equal(machoSupports(wrong,'arm64'),false);
 assert.equal(machoSupports(Buffer.from('MZ executable'),'arm64'),false);
 assert.equal(machoSupports(thin(ARM),'ia32'),false);
});
test('explicit media dependency selection pins real files and refuses missing, changed or wrong-architecture inputs',()=>{
 const root=makeDir(),store=path.join(root,'profile'),ffmpeg=file(path.join(root,'bin','ffmpeg'),universal()),ffprobe=file(path.join(root,'bin','ffprobe'),thin(ARM));
 const arm={root:store,arch:'arm64'};
 assert.throws(()=>resolveMediaTool('ffmpeg',arm),{code:'DEPENDENCY_MISSING'});
 assert.throws(()=>configureTools({ffmpeg,ffprobe},{root:store,arch:'x64'}),{code:'DEPENDENCY_ARCH'});
 configureTools({ffmpeg,ffprobe},arm);
 assert.equal(resolveMediaTool('ffmpeg',arm).path,ffmpeg);
 assert.equal(resolveMediaTool('ffprobe',arm).path,ffprobe);
 assert.throws(()=>resolveMediaTool('node',arm),{code:'DEPENDENCY_MISSING'});
 assert.throws(()=>resolveMediaTool('ffprobe',{...arm,arch:'x64'}),{code:'DEPENDENCY_ARCH'});
 fs.appendFileSync(ffmpeg,Buffer.from('changed'));
 assert.throws(()=>resolveMediaTool('ffmpeg',arm),{code:'DEPENDENCY_CHANGED'});
 assert.throws(()=>configureTools({ffmpeg:'ffmpeg',ffprobe},arm),{code:'DEPENDENCY_PATH'});
});
test('bundle preflight verifies the target slice and declares the real C6 entry in Electron resources',()=>{
 const root=path.join(makeDir(),'Electron.app');
 file(path.join(root,'Contents','Info.plist'),'synthetic');
 file(path.join(root,'Contents','MacOS','Electron'),thin(INTEL));
 fs.mkdirSync(path.join(root,'Contents','Resources'),{recursive:true});
 assert.throws(()=>inspectBundle(root,'arm64'),{code:'DEPENDENCY_ARCH'});
 const found=inspectBundle(root,'x64');
 assert.equal(found.target,'darwin-x64');
 assert.equal(found.main,'desktop/c6-main.cjs');
 assert.equal(found.appDirectory,path.join(root,'Contents','Resources','app'));
 assert.throws(()=>inspectBundle(root,'ia32'),{code:'DEPENDENCY_ARCH'});
});

test('Darwin recovery preserves live and unrecognized owners, and a proven abandoned guard is replaced once',()=>{
 const {DarwinProjectLock}=require('../desktop/macos-project-lock.cjs');
 const root=makeDir();
 let busy=false;
 const options={tryLock:()=>!busy};
 const a=new DarwinProjectLock(root,'session',options);
 assert.equal(a.acquire().recovered,false);a.release();assert.equal(fs.existsSync(a.file),false);
 const v=new DarwinProjectLock(root,'video',options);v.acquire();
 // A competing process would see LOCK_NB fail while this descriptor is held.
 busy=true;
 const other=new DarwinProjectLock(root,'video',options);assert.equal(other.status().recoverable,false);
 assert.throws(()=>other.acquire(),{code:'VIDEO_WORKER_LOCKED'});
 const before=fs.readFileSync(v.file);
 assert.throws(()=>other.recover(v.digest),{code:'VIDEO_WORKER_LOCKED'});
 assert.deepEqual(fs.readFileSync(v.file),before);
 // Simulate kernel close on process exit without deleting the marker.
 fs.closeSync(v.fd);busy=false;
 const abandoned=other.status();assert.ok(abandoned.recoverable);
 assert.throws(()=>other.recover('0'.repeat(64)),{code:'DARWIN_LOCK_CHANGED'});
 assert.deepEqual(fs.readFileSync(v.file),before);
 assert.equal(other.recover(abandoned.digest).automaticPost,false);
 assert.equal(other.held,true);other.release();
 fs.writeFileSync(other.file,JSON.stringify({pid:7}));
 assert.throws(()=>other.acquire(),{code:'DARWIN_LOCK_INVALID'});
 assert.deepEqual(JSON.parse(fs.readFileSync(other.file)),{pid:7});
});

test('Darwin release requires the exact marker and keeps the owner held when unlink fails',()=>{
 const {DarwinProjectLock}=require('../desktop/macos-project-lock.cjs');
 const lock=new DarwinProjectLock(makeDir(),'session',{tryLock:()=>true});
 lock.acquire();
 const original=fs.readFileSync(lock.file);
 fs.writeFileSync(lock.file,JSON.stringify({pid:99}));
 assert.throws(()=>lock.release(),{code:'DARWIN_LOCK_INVALID'});
 assert.equal(lock.held,true);
 fs.writeFileSync(lock.file,original);
 lock.release();
 assert.equal(lock.held,false);
 assert.equal(fs.existsSync(lock.file),false);
});

const platformGuard=process.platform==='darwin'?path.join(__dirname,'../desktop/macos-lock-'+process.arch+'.node'):path.join(__dirname,'../tools/AICG-MCP.exe');
test('Darwin advisory sidecar is excluded from saved library backups',{skip:fs.existsSync(platformGuard)?false:'Native project lock dependency is not provisioned in this source checkout'},async()=>{
 const {DarwinProjectLock}=require('../desktop/macos-project-lock.cjs');
 const {UnifiedService}=require('../desktop/unified-service.cjs');
 const {UnifiedRepository}=require('../desktop/unified-repository.cjs');
 const id=()=>require('node:crypto').randomUUID();
 const root=makeDir(),library=path.join(root,'library'),backup=path.join(root,'backup');
 const work=new UnifiedService(library);await work.init();
 try{
  const project=id();
  await work.workspaceCommand({commandId:id(),expectedRevision:work.data.editRevision,operation:{type:'project-create',id:project,name:'Synthetic Darwin backup fixture',description:'No assets'}});
  await work.selectProject(project);
  const fixture=path.join(library,'runtime','darwin-guard-fixture');fs.mkdirSync(fixture,{recursive:true});
  const lock=new DarwinProjectLock(fixture,'video',{tryLock:()=>true});lock.acquire();lock.release();
  assert.ok(fs.existsSync(lock.guard));
  await work.saveFromCanvas(project,id());
  await work.repo.backup(backup);
  const verified=await UnifiedRepository.verifyBackup(backup);
  assert.ok(Array.isArray(verified.files)&&verified.files.length>0);
  assert.ok(verified.files.every(f=>!f.path.includes('advisory')));
  const c7Manifest=path.join(backup,'complete.jsonl');
  const entries=fs.existsSync(c7Manifest)
   ? fs.readFileSync(c7Manifest,'utf8').trim().split('\n').map(line=>JSON.parse(line)).filter(row=>!row.manifest)
   : JSON.parse(fs.readFileSync(path.join(backup,'complete.json'),'utf8')).files;
  assert.ok(entries.length>0&&entries.every(f=>!f.path.includes('advisory')));
 }finally{await work.close();}
});

test('offline bundle deployment plan matches the installed profile and portable source proof',()=>{
 const {planOfflineDeployment}=require('../tools/macos-app-layout.cjs');
 const {deploymentProfile}=require('../desktop/deployment-profile.cjs');
 const {loadProtection,effectiveRoots,isProtectedPath}=require('../desktop/c6-protected-sources.cjs');
 const root=makeDir(),bundle=path.join(root,'AICG.app'),data=path.join(root,'synthetic-data');
 file(path.join(bundle,'Contents','Info.plist'),'synthetic');
 file(path.join(bundle,'Contents','MacOS','Electron'),universal());
 fs.mkdirSync(path.join(bundle,'Contents','Resources'),{recursive:true});
 const dataId='41c91a77-38ec-4232-900b-7bdba5d81701';
 for(const arch of ['arm64','x64']){
  const plan=planOfflineDeployment(bundle,arch,data,dataId);
  assert.equal(plan.target,'darwin-'+arch);
  assert.equal(plan.packageMain,'desktop/c6-main.cjs');
  assert.deepEqual(plan.build,{deploymentProfile:{version:2,executionMode:'offline-test',dataId,dataRoot:data},
   offlineOnly:true,supplierAPIEnabled:false,formalDataEnabled:false,engineeringRealAPITestsApproved:false});
  assert.equal(plan.agentEnabled,true);
  assert.equal(fs.existsSync(plan.appDirectory),false);
  assert.equal(fs.existsSync(data),false);
 }
 const plan=planOfflineDeployment(bundle,'arm64',data,dataId);
 assert.throws(()=>planOfflineDeployment(bundle,'x64',path.join(bundle,'Contents','local-data'),dataId),{code:'DEPLOYMENT_PROFILE'});
 assert.throws(()=>planOfflineDeployment(bundle,'arm64',root,dataId),{code:'DEPLOYMENT_PROFILE'});
 assert.throws(()=>planOfflineDeployment(bundle,'arm64','relative-dir',dataId),{code:'DEPLOYMENT_PROFILE'});
 assert.throws(()=>planOfflineDeployment(bundle,'arm64',data,'bad-id'),{code:'DEPLOYMENT_PROFILE'});
 const linked=path.join(root,'linked');
 fs.mkdirSync(data);
 fs.symlinkSync(data,linked,'junction');
 assert.throws(()=>planOfflineDeployment(bundle,'arm64',linked,dataId),{code:'PATH_LINK'});
 file(path.join(data,'.aicg-deployment-data.json'),JSON.stringify(plan.dataMarker));
 const profile=deploymentProfile(plan.appDirectory,plan.build.deploymentProfile);
 assert.equal(profile.supplierAPIEnabled,false);
 assert.equal(profile.profile,path.join(data,'electron-profile'));
 file(path.join(plan.appDirectory,'review','SOURCE-BEFORE.json'),JSON.stringify(plan.sourceProof));
 const policy=file(path.join(plan.appDirectory,'review','PORTABLE-PROTECTION.json'),fs.readFileSync(path.join(__dirname,'../review/PORTABLE-PROTECTION.json')));
 const protectedRoots=effectiveRoots(loadProtection(plan.appDirectory,profile));
 assert.equal(isProtectedPath(plan.appDirectory,protectedRoots),true);
 assert.equal(isProtectedPath(data,protectedRoots),false);
 fs.appendFileSync(policy,' ');
 assert.throws(()=>loadProtection(plan.appDirectory,profile),{code:'C6_PROTECTED_SOURCES'});
});

test('Darwin uses the verified Electron in the moved bundle and rejects changed bytes',()=>{
 const crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
 const oldBundle=path.join(makeDir(),'Electron.app'),bundle=path.join(makeDir(),'AICG Installed With Spaces.app');
 const oldBinary=file(path.join(oldBundle,'Contents','MacOS','Electron'),thin(INTEL));
 const root=path.join(oldBundle,'Contents','Resources','app','desktop','mcp');
 for(const name of ['native-bridge.cjs','client-policy.cjs']){
  file(path.join(root,name),fs.readFileSync(path.join(__dirname,'../desktop/mcp',name)));
 }
 const electronSha256=crypto.createHash('sha256').update(fs.readFileSync(oldBinary)).digest('hex');
 file(path.join(root,'external-runtime.json'),JSON.stringify({darwinBridge:{version:1,executable:oldBinary,electronSha256}}));
 fs.renameSync(oldBundle,bundle);
 const executable=path.join(bundle,'Contents','MacOS','Electron');
 const modulePath=path.join(bundle,'Contents','Resources','app','desktop','mcp','native-bridge.cjs');
 const probe=()=>spawnSync(process.execPath,['-e','Object.defineProperty(process,"platform",{value:"darwin"}); console.log(require(process.argv[1]).node())',modulePath],{encoding:'utf8'});
 const first=probe();
 assert.equal(first.status,0,first.stderr);
 assert.equal(first.stdout.trim(),executable);
 fs.appendFileSync(executable,Buffer.from('changed'));
 const changed=probe();
 assert.notEqual(changed.status,0);
 assert.match(changed.stderr,/MCP_BRIDGE_CHANGED/);
});
