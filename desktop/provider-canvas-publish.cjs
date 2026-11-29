'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const fail=code=>{throw Object.assign(Error(code),{code});};
const MIME_EXT=Object.freeze({'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','video/mp4':'.mp4'});
const PROTOCOLS=Object.freeze({
 GEMINI_OFFICIAL:{runner:'geminiFor',history:'geminiHistory',prefix:'gemini-',hashTaskId:true},
 OPENAI_OFFICIAL:{runner:'openaiFor',history:'openaiHistory',prefix:'openai-',hashTaskId:true},
 SD_WEBUI_LOCAL:{runner:'openaiFor',history:'openaiHistory',prefix:'openai-',hashTaskId:true},
 RUNWAY_OFFICIAL:{runner:'runwayFor',history:'runwayHistory',prefix:'runway-',hashTaskId:false},
 KLING_OFFICIAL:{runner:'klingFor',history:'klingHistory',prefix:'kling-',hashTaskId:true},
 BFL_OFFICIAL:{runner:'bflFor',history:'bflHistory',prefix:'bfl-',hashTaskId:true},
 MINIMAX_OFFICIAL:{runner:'minimaxFor',history:'minimaxHistory',prefix:'minimax-',hashTaskId:true},
 XAI_OFFICIAL:{runner:'xaiFor',history:'xaiHistory',prefix:'xai-',hashTaskId:true},
 WAN_OFFICIAL:{runner:'wanFor',history:'wanHistory',prefix:'wan-',hashTaskId:true}
});

function safeRoot(root){
 if(typeof root!=='string'||!path.isAbsolute(root))fail('PROVIDER_RESULT_SCOPE');
 for(let p=path.resolve(root);;p=path.dirname(p)){
  if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())fail('PROVIDER_RESULT_SCOPE');
  if(path.dirname(p)===p)break;
 }
 return path.resolve(root);
}

function verifiedResultFile(resultsDir,result,{taskId,protocol}={}){
 const dir=safeRoot(resultsDir);
 const ext=MIME_EXT[result?.mime];
 if(result?.verified!==true||!ext||typeof result.filename!=='string'||typeof result.sha256!=='string'||!/^[a-f0-9]{64}$/.test(result.sha256)||!Number.isSafeInteger(result.size)||result.size<=0||result.size>128*1024*1024)fail('PROVIDER_RESULT_SCOPE');
 if(!/^[A-Za-z0-9_-]{1,120}\.[a-f0-9]{64}\.(png|jpg|webp|mp4)$/.test(result.filename))fail('PROVIDER_RESULT_SCOPE');
 if(taskId!==undefined){
  const spec=Object.hasOwn(PROTOCOLS,protocol??'')?PROTOCOLS[protocol]:null;
  const expectedPrefix=spec&&!spec.hashTaskId?String(taskId):hash(String(taskId));
  if(result.filename!==expectedPrefix+'.'+result.sha256+ext)fail('PROVIDER_RESULT_SCOPE');
 }
 const file=path.join(dir,result.filename);
 if(path.dirname(path.resolve(file))!==dir)fail('PROVIDER_RESULT_SCOPE');
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size!==result.size||st.size>128*1024*1024)fail('PROVIDER_RESULT_SCOPE');
 if(hash(fs.readFileSync(file))!==result.sha256)fail('PROVIDER_RESULT_SCOPE');
 return {file,mime:result.mime,ext,kind:result.mime.startsWith('video/')?'asset.video':'asset.image'};
}

function resolveRunnerForTask(uiService,context,task){
 const protocol=task?.snapshot?.protocol;
 if(!Object.hasOwn(PROTOCOLS,protocol??'')||!task?.snapshot?.connectionId)return null;
 const spec=PROTOCOLS[protocol];
 if(typeof uiService?.[spec.runner]!=='function')return null;
 return {protocol,spec,runner:uiService[spec.runner](context,task.snapshot.connectionId)};
}

function findTaskByOperation(uiService,context,operationId){
 if(typeof operationId!=='string'||!operationId)return null;
 const owner=context?.owner;
 const matches=t=>t?.operationId===operationId&&(!owner||['libraryId','projectId','graphId','nodeId'].every(k=>!owner[k]||t.owner?.[k]===owner[k]));
 for(const spec of Object.values(PROTOCOLS)){
  if(!operationId.startsWith(spec.prefix)||typeof uiService?.[spec.history]!=='function')continue;
  try{
   const hit=uiService[spec.history](context).find(matches);
   if(hit)return hit;
  }catch{}
 }
 return uiService?.state?.tasks?.find(matches)??null;
}

function friendlyName(source,task,ext){
 const clean=v=>String(v??'').replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').replace(/\s+/g,' ').trim();
 const base=clean(source?.label)||clean(source?.humanCode)||'生成结果';
 const model=clean(task?.snapshot?.modelName||task?.snapshot?.provider||'');
 const raw=model?`${base}_${model}`:base;
 const stem=raw.slice(0,Math.max(1,120-ext.length)).trim()||'result';
 return stem+ext;
}

async function publishSavedProviderResult({service,task,root,target,measurements,guard,onPublished,throwOnError=false}){
 const r=task?.result;
 let stage;
 try{
  guard();
  if(!r?.verified||!task?.taskId){if(throwOnError)fail('PROVIDER_RESULT_MISSING');return {imported:false,alreadyOnCanvas:false,nodeId:null};}
  const info=verifiedResultFile(path.join(root,'results'),r,{taskId:task.taskId,protocol:task.snapshot?.protocol});
  const existing=service.graph.nodes.find(n=>n.kind===info.kind&&service.graph.mediaVersions?.[n.payload?.mediaVersionId]?.sha256===r.sha256);
  if(existing)return {imported:false,alreadyOnCanvas:true,nodeId:existing.id};
  const source=service.graph.nodes.find(n=>n.id===target.nodeId);
  if(!source){if(throwOnError)fail('PROJECT_REQUIRED');return {imported:false,alreadyOnCanvas:false,nodeId:null};}
  const {findFreePosition}=await import('../shared/free-position.mjs');
  const position=findFreePosition({x:Math.min(source.position.x+400,100000),y:source.position.y},service.graph.nodes,measurements,info.kind);
  if(!position){if(throwOnError)fail('LAYOUT_SPACE');return {imported:false,alreadyOnCanvas:false,nodeId:null};}
  stage=await service.prepare(info.file);
  guard();
  if(stage.metadata.sha256!==r.sha256||stage.metadata.size!==r.size){if(throwOnError)fail('PROVIDER_RESULT_SCOPE');return {imported:false,alreadyOnCanvas:false,nodeId:null};}
  const staged=service.stages?.get?.(stage.token);
  if(staged)staged.name=friendlyName(source,task,info.ext);
  const receipt=await service.confirm({token:stage.token,expectedRevision:target.expectedRevision,position},{independent:true});
  onPublished?.();
  return {imported:true,alreadyOnCanvas:false,nodeId:receipt?.createdIds?.[0]??null};
 }catch(err){
  if(throwOnError)throw err;
  return {imported:false,alreadyOnCanvas:false,nodeId:null};
 }finally{
  if(stage&&(!service.stages||service.stages.has(stage.token)))await service.cancel(stage.token).catch(()=>{});
 }
}

module.exports={PROTOCOLS,verifiedResultFile,resolveRunnerForTask,findTaskByOperation,friendlyName,publishSavedProviderResult};
