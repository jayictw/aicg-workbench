'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {inspectExecutable}=require('../desktop/macos-binaries.cjs');

function inspectBundle(bundle,arch){
 if(!path.isAbsolute(bundle)||!bundle.endsWith('.app'))throw Object.assign(new Error('Choose an unpacked Electron .app using an absolute path'),{code:'MACOS_BUNDLE'});
 const contents=path.join(bundle,'Contents');
 if(!fs.lstatSync(path.join(contents,'Info.plist')).isFile()||!fs.lstatSync(path.join(contents,'Resources')).isDirectory())throw Object.assign(new Error('Invalid Electron app layout'),{code:'MACOS_BUNDLE'});
 const executable=inspectExecutable(path.join(contents,'MacOS','Electron'),arch);
 return {
  target:'darwin-'+arch,
  appDirectory:path.join(contents,'Resources','app'),
  main:'desktop/c6-main.cjs',
  electron:executable,
 };
}

// Describe an unsigned offline test deployment without provisioning an app or profile.
function planOfflineDeployment(bundle,arch,dataRoot,dataId){
 const layout=inspectBundle(bundle,arch);
 const {boundary}=require('../desktop/unified-repository.cjs');
 const {PORTABLE_PROOF_SHA}=require('../desktop/c6-protected-sources.cjs');
 const fail=()=>{throw Object.assign(new Error('Choose a separate absolute data root and a valid deployment ID'),{code:'DEPLOYMENT_PROFILE'});};
 if(typeof dataRoot!=='string'||!path.isAbsolute(dataRoot)||typeof dataId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(dataId))fail();
 const programRoot=boundary(layout.appDirectory),root=boundary(dataRoot),bundleRoot=boundary(bundle);
 const contains=(parent,child)=>{const rel=path.relative(parent.toLowerCase(),child.toLowerCase());return rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);};
 if(contains(bundleRoot,root)||contains(root,bundleRoot))fail();
 return {
  ...layout,
  appDirectory:programRoot,
  packageMain:layout.main,
  build:{deploymentProfile:{version:2,executionMode:'offline-test',dataId,dataRoot:root},
   offlineOnly:true,supplierAPIEnabled:false,formalDataEnabled:false,engineeringRealAPITestsApproved:false},
  dataMarker:{version:1,product:'AICG-P4-TEST',dataId,programRoot},
  sourceProof:{version:3,policy:path.join(programRoot,'review','PORTABLE-PROTECTION.json'),policySha256:PORTABLE_PROOF_SHA,additionalProtectedRoots:[programRoot]},
  nativeLock:path.join(programRoot,'desktop','macos-lock-'+arch+'.node'),
  agentEnabled:true,
 };
}

function assembleOfflineDeployment(bundle,arch,dataRoot,dataId){
 return assemblePayload(planOfflineDeployment(bundle,arch,dataRoot,dataId));
}

function localBundleBuild(mode){
 const build={macosLocalInstall:1,codeRoot:'.',runtimeRoot:'runtime',offlineOnly:true,supplierAPIEnabled:false,
  formalDataEnabled:false,engineeringRealAPITestsApproved:false};
 if(mode==='user-native')Object.assign(build,{offlineOnly:false,supplierAPIEnabled:true,
  distributionExecution:{version:1,mode,requiresNativeGenerationConfirmation:true,realProviderTested:false}});
 if(require('../desktop/deployment-profile.cjs').macosInstallMode(build)!==mode)
  throw Object.assign(Error('Unsupported macOS distribution mode'),{code:'DEPLOYMENT_PROFILE'});
 return build;
}

const legacyDistributionFiles=require('../package.json').files.filter(name=>name.startsWith('workbench-source/'));

function assembleLocalBundle(bundle,arch,mode='offline-test'){
 const layout=inspectBundle(bundle,arch),appDirectory=require('../desktop/unified-repository.cjs').boundary(layout.appDirectory);
 const {PORTABLE_PROOF_SHA}=require('../desktop/c6-protected-sources.cjs');
 return assemblePayload({...layout,appDirectory,packageMain:layout.main,
  build:localBundleBuild(mode),
  sourceProof:{version:3,policy:'review/PORTABLE-PROTECTION.json',policySha256:PORTABLE_PROOF_SHA,additionalProtectedRoots:['.']},
  nativeLock:path.join(appDirectory,'desktop','macos-lock-'+arch+'.node'),agentEnabled:true});
}

function assemblePayload(plan){
 const source=path.resolve(__dirname,'..');
 const cp=(from,to)=>fs.cpSync(from,to,{recursive:true,force:false,errorOnExist:true});
 const manifest=require('../integration-build.json');
 const policy=path.join(source,'review','PORTABLE-PROTECTION.json');
 if(crypto.createHash('sha256').update(fs.readFileSync(policy)).digest('hex')!==plan.sourceProof.policySha256)throw Error('C6_PROTECTED_SOURCES');
 if(fs.existsSync(plan.appDirectory)||plan.dataMarker&&fs.existsSync(plan.build.deploymentProfile.dataRoot))throw Error('MACOS_OFFLINE_DESTINATION_EXISTS');
 if(!require('../desktop/mcp/external-runtime.json').disabled||
    !fs.statSync(path.join(source,'dist','index.html')).isFile()||
    !fs.statSync(path.join(source,'desktop',path.basename(plan.nativeLock))).isFile())throw Error('MACOS_OFFLINE_PAYLOAD');
 // Both destinations must be new. The application bundle and user data are separate.
 fs.mkdirSync(plan.appDirectory,{mode:plan.dataMarker?0o700:0o755});
 if(plan.dataMarker)fs.mkdirSync(plan.build.deploymentProfile.dataRoot,{mode:0o700});
 const entries=['desktop','shared','studio-domain','workbench-domain','skills','dist'];
 if(plan.build.distributionExecution?.mode==='user-native')entries.push(...legacyDistributionFiles);
 else entries.push('workbench-source');
 for(const entry of entries){
  const dest=path.join(plan.appDirectory,entry);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  cp(path.join(source,entry),dest);
 }
 fs.mkdirSync(path.join(plan.appDirectory,'tools'));
 const front='tools/connect-native-codex.cjs';
 cp(path.join(source,front),path.join(plan.appDirectory,front));
 const write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:plan.dataMarker?0o600:0o644});
 fs.mkdirSync(path.join(plan.appDirectory,'review'));
 cp(policy,path.join(plan.appDirectory,'review','PORTABLE-PROTECTION.json'));
 write(path.join(plan.appDirectory,'review','SOURCE-BEFORE.json'),plan.sourceProof);
 const bridgeRoot=path.join(plan.appDirectory,'desktop/mcp');
 const hashFile=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 const bridgeFiles=[front,'desktop/mcp/external-adapter.cjs','desktop/mcp/darwin-local-bridge.cjs','desktop/'+path.basename(plan.nativeLock)];
 fs.writeFileSync(path.join(bridgeRoot,'native-bridge-pins.json'),JSON.stringify({files:Object.fromEntries(bridgeFiles.map(name=>[name,hashFile(path.join(plan.appDirectory,name))]))}));
 fs.writeFileSync(path.join(bridgeRoot,'external-runtime.json'),JSON.stringify({...require('../desktop/mcp/external-runtime.json'),disabled:false,darwinBridge:{version:1,electronSha256:hashFile(plan.electron.path)}}));
 write(path.join(plan.appDirectory,'package.json'),{name:'aicg-workbench',version:require('../package.json').version,type:'module',main:plan.packageMain,...(plan.dataMarker?{}:{productName:'AICG Workbench'})});
 write(path.join(plan.appDirectory,'integration-build.json'),{...manifest,...plan.build,...(plan.dataMarker?{codeRoot:plan.appDirectory,runtimeRoot:path.join(plan.appDirectory,'runtime')}: {})});
 if(plan.dataMarker)write(path.join(plan.build.deploymentProfile.dataRoot,'.aicg-deployment-data.json'),plan.dataMarker);
 return plan;
}

if(require.main===module){
 const [bundle,arch,flag,dataRoot,dataId]=process.argv.slice(2);
 try{
  if(process.argv.length===4)console.log(JSON.stringify(inspectBundle(bundle,arch),null,2));
  else if(process.argv.length===5&&flag==='--local-assemble')console.log(JSON.stringify(assembleLocalBundle(bundle,arch),null,2));
  else if(process.argv.length===7&&['--offline-plan','--offline-assemble'].includes(flag))console.log(JSON.stringify((flag==='--offline-plan'?planOfflineDeployment:assembleOfflineDeployment)(bundle,arch,dataRoot,dataId),null,2));
  else{
   console.error('Usage: node tools/macos-app-layout.cjs /absolute/path/to/Electron.app arm64|x64 [--local-assemble | --offline-plan|--offline-assemble /absolute/test-data-root data-id]');
   process.exitCode=1;
  }
 }catch(err){console.error(err.code??'MACOS_BUNDLE');process.exitCode=1;}
}
module.exports={inspectBundle,planOfflineDeployment,assembleOfflineDeployment,assembleLocalBundle,localBundleBuild,legacyDistributionFiles};
