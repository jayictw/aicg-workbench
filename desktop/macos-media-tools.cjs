'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {inspectExecutable}=require('./macos-binaries.cjs');

function fail(code){
 throw Object.assign(new Error('Select the installed macOS FFmpeg and ffprobe executables for this architecture. '+code),{code});
}
const registryRoot=()=>path.join(os.homedir(),'Library','Application Support','AICG','Workbench-macOS');
const names=['ffmpeg','ffprobe'];

function configureTools(selection,{root=registryRoot(),arch=process.arch}={}){
 if(!selection||Object.keys(selection).sort().join(',')!=='ffmpeg,ffprobe')fail('DEPENDENCY_CONFIG_INTEGRITY');
 const tools=Object.fromEntries(names.map(name=>[name,inspectExecutable(selection[name],arch)]));
 fs.mkdirSync(root,{recursive:true,mode:0o700});
 if(fs.realpathSync.native(root)!==path.resolve(root))fail('DEPENDENCY_PATH');
 const file=path.join(root,'media-tools.json'),temp=path.join(root,'media-tools-'+crypto.randomUUID()+'.tmp');
 fs.writeFileSync(temp,JSON.stringify({version:1,arch,tools})+'\n',{flag:'wx',mode:0o600});
 try{fs.renameSync(temp,file);}
 finally{fs.rmSync(temp,{force:true});}
 return {arch,tools};
}

function resolveMediaTool(name,{root=registryRoot(),arch=process.arch}={}){
 if(!names.includes(name))fail('DEPENDENCY_MISSING');
 const file=path.join(root,'media-tools.json');
 let doc;
 try{
  const st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>16384||fs.realpathSync.native(file)!==path.resolve(file))fail('DEPENDENCY_PATH');
  doc=JSON.parse(fs.readFileSync(file,'utf8'));
 }catch(err){if(err.code?.startsWith('DEPENDENCY_'))throw err;fail(err.code==='ENOENT'?'DEPENDENCY_MISSING':'DEPENDENCY_CONFIG_INTEGRITY');}
 if(!doc||doc.version!==1||!doc.tools)fail('DEPENDENCY_CONFIG_INTEGRITY');
 if(doc.arch!==arch)fail('DEPENDENCY_ARCH');
 const saved=doc.tools[name];
 if(!saved||!/^[a-f0-9]{64}$/.test(saved.sha256??''))fail('DEPENDENCY_CONFIG_INTEGRITY');
 let tool;
 try{tool=inspectExecutable(saved.path,arch);}
 catch(err){if(err.code?.startsWith('DEPENDENCY_'))throw err;fail(err.code==='ENOENT'?'DEPENDENCY_MISSING':'DEPENDENCY_CHANGED');}
 if(tool.sha256!==saved.sha256)fail('DEPENDENCY_CHANGED');
 return {...tool,version:null};
}
if(require.main===module){
 const [ffmpeg,ffprobe]=process.argv.slice(2);
 try{
  if(process.platform!=='darwin'||process.argv.length!==4)fail('DEPENDENCY_ARGUMENTS');
  configureTools({ffmpeg,ffprobe});
  console.log('Configured FFmpeg and ffprobe for AICG Workbench.');
 }catch(err){
  console.error(err.code??'DEPENDENCY_CONFIG_INTEGRITY');
  process.exitCode=1;
 }
}
module.exports={configureTools,resolveMediaTool};
