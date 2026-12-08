'use strict';
const fs=require('node:fs/promises'),fss=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{error,hash}=require('./media.cjs');
const {normalizeRoots,isProtectedPath}=require('./protected-roots.cjs');
const keys=['projectId','graphId','nodeId','resultId','mediaVersionId','expectedRevision','confirmation'];
const fail=(code='RESULT_FILE_SCOPE')=>{throw error(code,'此明確結果的本地檔案不可用或歸屬已變更；原成果保留');};
const MIME_EXT={'image/png':'.png','image/jpeg':'.jpg','image/jpg':'.jpg','image/webp':'.webp','video/mp4':'.mp4','video/quicktime':'.mov','audio/mpeg':'.mp3','audio/wav':'.wav'};
const ALLOWED_EXT_BY_TYPE={image:['.png','.jpg','.jpeg','.webp'],video:['.mp4','.mov'],audio:['.mp3','.wav']};
function mediaExtension(m){
 const allowed=ALLOWED_EXT_BY_TYPE[m?.type]??[];
 const rawExt=typeof m?.ext==='string'?m.ext.toLowerCase():'';
 if(rawExt&&allowed.includes(rawExt))return rawExt==='.jpeg'?'.jpg':rawExt;
 const fromMime=MIME_EXT[String(m?.mime??'').toLowerCase()];
 if(fromMime&&allowed.includes(fromMime))return fromMime;
 return m?.type==='video'?'.mp4':m?.type==='audio'?'.mp3':'.png';
}
function compatibleExtensions(ext){
 return ext==='.jpg'?['.jpg','.jpeg']:[ext];
}
function sanitizeNameSegment(raw,fallback='result',maxLen=72){
 const cleaned=String(raw??'').replace(/[\\/:*?"<>|\u0000-\u001f]/g,' ').replace(/\s+/g,' ').trim().replace(/^[.\-\s]+|[.\s]+$/g,'').slice(0,maxLen).replace(/[.\s]+$/g,'');
 if(!cleaned||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned))return fallback;
 return cleaned;
}
function suggestedFileName(n,m,{includeHash=false}={}){
 const ext=mediaExtension(m);
 const code=sanitizeNameSegment(n?.humanCode??'','',24);
 const label=sanitizeNameSegment(n?.label??'','',64);
 let base=label||code||'result';
 if(code&&label&&!label.toLowerCase().startsWith(code.toLowerCase()))base=`${code}-${label}`;
 if(includeHash)base=`${base}-${String(m.sha256).slice(0,8)}`;
 return `${base}${ext}`;
}
async function fileMatchesMedia(filePath,m){
 try{
  const st=await fs.lstat(filePath);
  if(!st.isFile()||st.isSymbolicLink()||st.size!==m.size)return false;
  const bytes=await fs.readFile(filePath);
  return bytes.length===m.size&&hash(bytes)===m.sha256;
 }catch{return false;}
}
class ResultFiles{
 constructor(getService,{showItem,chooseSave=null,exportRoot=null,protectedRoots=[]}={}){
  this.getService=getService;
  this.showItem=showItem;
  this.chooseSave=chooseSave;
  this.exportRoot=exportRoot?path.resolve(exportRoot):null;
  this.protectedRoots=normalizeRoots(protectedRoots);
  this.lastSaved=new Map();
  this.busy=false;
 }
 async revealAgent(req){if(req.confirmation!==undefined)fail('RESULT_FILE_CLICK_REQUIRED');return this.reveal({...req,confirmation:'agent-authorized-result/1'});}
 resolve(req){
  const s=this.getService();if(!s?.graph)fail();s.core.exact(req,keys);
  for(const k of keys.slice(0,5))s.core.id(req[k]);
  if(!['trusted-result-file-click/1','agent-authorized-result/1'].includes(req.confirmation))fail('RESULT_FILE_CLICK_REQUIRED');
  const g=s.graph;if(req.projectId!==g.projectId||req.graphId!==g.graphId||req.expectedRevision!==g.revision||s.host.activeProjectId!==g.projectId)fail();
  const n=g.nodes.find(n=>n.id===req.nodeId),r=g.results[req.resultId],m=g.mediaVersions[req.mediaVersionId],run=g.runs[r?.runId];
  if(!['generate.image','generate.video'].includes(n?.kind)||r?.producerNodeId!==n.id||r.mediaStatus!=='ready'||r.mediaVersionId!==req.mediaVersionId||m?.resultId!==r.id||run?.nodeId!==n.id||run.state!=='succeeded'||!run.resultIds.includes(r.id)||!['image','video'].includes(m.type)||!Number.isSafeInteger(m.size)||m.size<=0||!(/^[a-f0-9]{64}$/).test(m.sha256))fail();
  if(r.mode.startsWith('byteplus-')){
   const version=run.snapshot?.capability?.id;
   if(version==='byteplus-workbench/generation/1')s.verifyGraph(g);
   else if(['byteplus-workbench/generation/2','byteplus-workbench/generation/3','byteplus-workbench/generation/4'].includes(version))require('./byteplus-result-authority.cjs').verifyRun(s,g,run);
   else fail();
  }
  s.checkMediaBytes(m);return {s,n,r,m,target:path.resolve(s.repo.contentPath(m))};
 }
 async verified(req){
  const initial=this.resolve(req),{s,m,target}=initial,root=path.resolve(s.repo.media),relative=path.relative(root,target);
  if(!relative||relative.startsWith('..')||path.isAbsolute(relative))fail('RESULT_FILE_PATH');
  // Inspect every ancestor, including the repository root: junctions must not
  // turn a trusted content name into a different filesystem destination.
  for(let p=target;;p=path.dirname(p)){
   const st=await fs.lstat(p);if(st.isSymbolicLink()||(p===target?!st.isFile():!st.isDirectory()))fail('RESULT_FILE_PATH');
   if(p===path.dirname(p))break;
  }
  if((await fs.realpath(target)).toLowerCase()!==target.toLowerCase())fail('RESULT_FILE_PATH');
  const h=await fs.open(target,'r');try{const st=await h.stat(),bytes=await h.readFile();if(!st.isFile()||st.size!==m.size||bytes.length!==m.size||hash(bytes)!==m.sha256)fail('RESULT_FILE_INTEGRITY');}finally{await h.close();}
  const current=this.resolve(req);if(current.s!==s||current.target!==target||current.m.sha256!==m.sha256||current.m.size!==m.size)fail();
  return current;
 }
 async materializeReadableCopy(verified){
  const {s,n,m,target}=verified;
  const projectList=s.host?.data?.business?.projects;
  const projObj=Array.isArray(projectList)?projectList.find(p=>p?.id===s.graph.projectId):projectList?.[s.graph.projectId];
  const projName=sanitizeNameSegment(projObj?.name??'','',40);
  const projIdPart=sanitizeNameSegment(s.graph.projectId,'project',24);
  const folderName=projName?`${projName}-${projIdPart.slice(-8)}`:projIdPart;
  const folder=path.resolve(this.exportRoot,folderName);
  const relFolder=path.relative(this.exportRoot,folder);
  if(!relFolder||relFolder.startsWith('..')||path.isAbsolute(relFolder))fail('RESULT_FILE_PATH');
  await fs.mkdir(folder,{recursive:true});
  for(let p=folder;;p=path.dirname(p)){
   const st=await fs.lstat(p);if(st.isSymbolicLink()||!st.isDirectory())fail('RESULT_FILE_PATH');
   if(p===path.dirname(p))break;
  }
  const realFolder=await fs.realpath(folder);
  if(realFolder.toLowerCase()!==folder.toLowerCase())fail('RESULT_FILE_PATH');
  const dest=path.join(realFolder,suggestedFileName(n,m,{includeHash:true}));
  if(await fileMatchesMedia(dest,m))return dest;
  let temp=path.join(realFolder,'.aicg-export-'+crypto.randomUUID()+'.part');
  try{
   await fs.copyFile(target,temp,fss.constants.COPYFILE_EXCL);
   const bytes=await fs.readFile(temp);
   if(bytes.length!==m.size||hash(bytes)!==m.sha256)throw error('RESULT_FILE_INTEGRITY','導出暫存檔核對失敗');
   const h=await fs.open(temp,'r+');try{await h.sync();}finally{await h.close();}
   await fs.rename(temp,dest);
   temp=null;
   return dest;
  }finally{if(temp)await fs.unlink(temp).catch(()=>{});}
 }
 async reveal(req){
  const verified=await this.verified(req);
  let revealTarget=verified.target;
  const key=`${verified.s.graph.projectId}:${verified.r.id}:${verified.r.mediaVersionId}`;
  if(this.exportRoot&&path.extname(verified.target).toLowerCase()==='.bin'){
   const savedPath=this.lastSaved.get(key);
   if(savedPath&&!isProtectedPath(savedPath,this.protectedRoots)&&await fileMatchesMedia(savedPath,verified.m)){
    revealTarget=savedPath;
   }else{
    revealTarget=await this.materializeReadableCopy(verified);
   }
  }
  const current=this.resolve(req);if(current.s!==verified.s||current.target!==verified.target||current.m.sha256!==verified.m.sha256||current.m.size!==verified.m.size)fail();
  // No await between the final active-project check and native file-manager API.
  this.showItem(revealTarget);return {requested:true,resultId:req.resultId,mediaVersionId:req.mediaVersionId,path:revealTarget};
 }
 async saveAs(req){
  if(typeof this.chooseSave!=='function')throw error('SAVE_AS_UNAVAILABLE','另存功能暫不可用');
  if(this.busy)throw error('SAVE_AS_BUSY','另存操作正在進行');
  this.busy=true;let temp=null;
  try{
   const verified=await this.verified(req),{s,n,r,m,target:source}=verified;
   const ext=mediaExtension(m),allowedExts=compatibleExtensions(ext),defaultName=suggestedFileName(n,m,{includeHash:false});
   const chosen=await this.chooseSave({defaultName,ext,mediaType:m.type});
   const afterDialog=this.resolve(req);
   if(afterDialog.s!==s||afterDialog.target!==source||afterDialog.m.sha256!==m.sha256||afterDialog.m.size!==m.size)fail();
   if(!chosen||chosen.canceled||!chosen.filePath)return {cancelled:true};
   if(typeof chosen.filePath!=='string'||!path.isAbsolute(chosen.filePath)||chosen.filePath.startsWith('\\\\'))throw error('SAVE_AS_PATH','請選擇本機完整儲存路徑');
   const target=path.resolve(chosen.filePath),name=path.basename(target),parent=path.dirname(target),chosenExt=path.extname(name).toLowerCase();
   if(!allowedExts.includes(chosenExt)||/[\\/:*?"<>|\u0000-\u001f]/.test(name)||name.length>160||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)||name.startsWith('-'))throw error('SAVE_AS_NAME','請使用有效的本機檔名與對應副檔名');
   const realParent=await fs.realpath(parent),parentSt=await fs.lstat(parent);
   if(!parentSt.isDirectory()||parentSt.isSymbolicLink()||realParent.toLowerCase()!==path.resolve(parent).toLowerCase())throw error('SAVE_AS_PATH','另存資料夾不能是連結或重新導向');
   if(isProtectedPath(target,this.protectedRoots)||['.git','.codex','.aws','.agents'].some(p=>target.toLowerCase().split(path.sep).includes(p)))throw error('SAVE_AS_PROTECTED','此位置屬於保全來源或系統資料，請另選資料夾');
   if(fss.existsSync(target)){const existing=await fs.lstat(target);if(existing.isSymbolicLink()||!existing.isFile())throw error('SAVE_AS_PATH','目標位置不是可覆寫的一般檔案');}
   temp=path.join(realParent,'.aicg-export-'+crypto.randomUUID()+'.part');
   await fs.copyFile(source,temp,fss.constants.COPYFILE_EXCL);
   const bytes=await fs.readFile(temp);
   if(bytes.length!==m.size||hash(bytes)!==m.sha256)throw error('SAVE_AS_VERIFY','另存暫存檔核對失敗');
   const h=await fs.open(temp,'r+');try{await h.sync();}finally{await h.close();}
   const finalCheck=this.resolve(req);
   if(finalCheck.s!==s||finalCheck.target!==source||finalCheck.m.sha256!==m.sha256||finalCheck.m.size!==m.size)fail();
   await fs.rename(temp,target);
   temp=null;
   this.lastSaved.set(`${s.graph.projectId}:${r.id}:${r.mediaVersionId}`,target);
   return {saved:true,path:target,fileName:path.basename(target),bytes:m.size,sha256:m.sha256};
  }finally{if(temp)await fs.unlink(temp).catch(()=>{});this.busy=false;}
 }
}
module.exports={ResultFiles,mediaExtension,suggestedFileName};
