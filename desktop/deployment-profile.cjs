 'use strict';
const fs=require('node:fs'),path=require('node:path'),{boundary}=require('./unified-repository.cjs');
const fail=()=>{throw Object.assign(Error('Installed application data/profile ownership is invalid'),{code:'DEPLOYMENT_PROFILE'});};
function deploymentProfile(base,config,local=false){
 if(config===undefined)return null;
 try{
  if(fs.existsSync(path.resolve(base)+'.dependency-lock')||fs.existsSync(path.resolve(base)+'.dependency-lock.recovering'))fail();
  if(!config||![1,2].includes(config.version)||Object.keys(config).sort().join(',')!==(config.version===1?'dataId,dataRoot,version':'dataId,dataRoot,executionMode,version')||config.version===2&&!((local?['local-only','user-native']:['offline-test','user-native']).includes(config.executionMode))||typeof config.dataRoot!=='string'||!path.isAbsolute(config.dataRoot)||!local&&(typeof config.dataId!=='string'||!/^[a-f0-9-]{36}$/.test(config.dataId)))fail();
  const programRoot=boundary(path.resolve(base)),root=boundary(path.resolve(config.dataRoot)),contains=(a,b)=>{const r=path.relative(a,b);return !r.startsWith('..')&&!path.isAbsolute(r);};
  if(contains(programRoot,root)||contains(root,programRoot))fail();
  const file=path.join(root,'.aicg-deployment-data.json'),st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>4096)fail();
  const owner=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));if(owner.version!==1||owner.product!=='AICG-P4-TEST'||(local?!/^[a-f0-9-]{36}$/.test(owner.dataId??''):owner.dataId!==config.dataId)||typeof owner.programRoot!=='string'||path.resolve(owner.programRoot).toLowerCase()!==programRoot.toLowerCase())fail();
  return Object.freeze({programRoot,root,profile:path.join(root,'electron-profile'),session:path.join(root,'electron-session'),personal:path.join(root,'personal'),useQaStubs:false,...(local?{macosLocal:true,dataId:owner.dataId}:{}),executionMode:config.version===2?config.executionMode:'offline-test',supplierAPIEnabled:config.version===2&&config.executionMode==='user-native'});
 }catch{fail();}
}
function macosInstallMode(build){
 if(build.macosLocalInstall!==1||build.codeRoot!=='.'||build.runtimeRoot!=='runtime'||build.deploymentProfile!==undefined||
    build.ownerTestIsolation!==undefined||build.formalDataEnabled!==false||build.engineeringRealAPITestsApproved!==false)fail();
 const release=build.distributionExecution;
 if(release===undefined&&build.offlineOnly===true&&build.supplierAPIEnabled===false)return 'offline-test';
 if(release?.version===1&&release.mode==='user-native'&&release.requiresNativeGenerationConfirmation===true&&
    release.realProviderTested===false&&build.offlineOnly===false&&build.supplierAPIEnabled===true)return 'user-native';
 fail();
}
function resolveLocalBuild(base,build,home,initialize=false){
 const executionMode=macosInstallMode(build)==='user-native'?'user-native':'local-only';
 const programRoot=boundary(base),bundle=path.resolve(programRoot,'../../..');
 if(path.join(bundle,'Contents','Resources','app')!==programRoot||!bundle.endsWith('.app')||
    (initialize&&(!fs.existsSync(programRoot)||fs.realpathSync(programRoot)!==programRoot)))fail();
 const root=boundary(path.join(home,'Library','Application Support','AICG Workbench'));
 const relation=path.relative(bundle,root), reverse=path.relative(root,bundle);
 if([relation,reverse].some(rel=>rel===''||!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)))fail();
 if(initialize&&!fs.existsSync(root)){
  fs.mkdirSync(path.dirname(root),{recursive:true});
  fs.mkdirSync(root,{mode:0o700});
  fs.writeFileSync(path.join(root,'.aicg-deployment-data.json'),JSON.stringify({version:1,product:'AICG-P4-TEST',
   dataId:require('node:crypto').randomUUID(),programRoot}),{flag:'wx',mode:0o600});
 }
 const config={version:2,executionMode,dataRoot:root,dataId:null};
 const installedProfile=deploymentProfile(programRoot,config,true);
 return {...build,codeRoot:programRoot,runtimeRoot:boundary(path.join(root,'agent-runtime')),
  deploymentProfile:{...config,dataId:installedProfile.dataId},installedProfile};
}
function readBuild(base,build=require('../integration-build.json'),initialize=false){
 if(build.macosLocalInstall===undefined)return build;
 if(process.platform!=='darwin')fail();
 return resolveLocalBuild(base,build,fs.realpathSync(require('node:os').userInfo().homedir),initialize);
}
function runtimeDirectory(base){
 const build=readBuild(base);
 return build.macosLocalInstall===1?build.runtimeRoot:path.join(base,'runtime');
}
module.exports={deploymentProfile,readBuild,runtimeDirectory,resolveLocalBuild,macosInstallMode};
