'use strict';
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {inspect:defaultInspect}=require('./media.cjs');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const uid=p=>p+'-'+crypto.randomUUID();
const fail=code=>{throw Object.assign(Error(code),{code});};
const MIME_EXT=Object.freeze({'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','video/mp4':'.mp4'});
const PROTOCOLS=Object.freeze({
 GEMINI_OFFICIAL:{runner:'geminiFor',history:'geminiHistory',prefix:'gemini-',hashTaskId:true},
 OPENAI_OFFICIAL:{runner:'openaiFor',history:'openaiHistory',prefix:'openai-',hashTaskId:true},
 SD_WEBUI_LOCAL:{runner:'openaiFor',history:'openaiHistory',prefix:'openai-',hashTaskId:true},
 OLLAMA_IMAGE_0150:{runner:'openaiFor',history:'openaiHistory',prefix:'openai-',hashTaskId:true},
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

function findExistingTaskResult(graph,nodeId,task,sha256){
 const opId=typeof task?.operationId==='string'&&task.operationId?task.operationId:null;
 for(const res of Object.values(graph.results??{})){
  if(res?.producerNodeId!==nodeId||res.mediaStatus!=='ready')continue;
  const media=graph.mediaVersions?.[res.mediaVersionId];
  const run=graph.runs?.[res.runId];
  if(media?.sha256===sha256||(opId&&run?.snapshot?.capability?.operationId===opId)){
   return res;
  }
 }
 return null;
}

async function copyVerifiedBlobToRepo(service,sourceFile,meta){
 const dest=service.repo.contentPath(meta);
 const existed=fs.existsSync(dest);
 if(typeof service.repo.host?.repo?.putFile==='function'){
  await service.repo.host.repo.putFile(sourceFile,meta);
  return {dest,copied:!existed};
 }
 await fsp.mkdir(path.dirname(dest),{recursive:true});
 if(!existed){
  const temp=dest+'.'+crypto.randomUUID()+'.tmp';
  try{
   await fsp.copyFile(sourceFile,temp,fs.constants.COPYFILE_EXCL);
   const h=await fsp.open(temp,'r+');
   try{await h.sync();}finally{await h.close();}
   try{await fsp.rename(temp,dest);}catch(e){if(e.code!=='EEXIST')throw e;}
  }finally{await fsp.unlink(temp).catch(()=>{});}
 }
 return {dest,copied:!existed};
}

async function publishSavedProviderResult({service,task,root,target,guard,onPublished,throwOnError=false,inspect=defaultInspect}){
 const r=task?.result;
 const empty={imported:false,alreadyOnCanvas:false,nodeId:null,resultId:null,mediaVersionId:null};
 let locked=false,copiedBlob=null,committed=false;
 try{
  service.requireWritable?.();
  guard();
  if(!r?.verified||!task?.taskId){if(throwOnError)fail('PROVIDER_RESULT_MISSING');return empty;}
  const info=verifiedResultFile(path.join(root,'results'),r,{taskId:task.taskId,protocol:task.snapshot?.protocol});
  const source=service.graph.nodes.find(n=>n.id===target.nodeId);
  if(!source){if(throwOnError)fail('PROJECT_REQUIRED');return empty;}
  const isVideo=info.kind==='asset.video',expectedKind=isVideo?'generate.video':'generate.image',mediaType=isVideo?'video':'image';
  if(source.kind!==expectedKind){if(throwOnError)fail('RESULT_TYPE_MISMATCH');return empty;}
  const existing=findExistingTaskResult(service.graph,source.id,task,r.sha256);
  if(existing)return {imported:false,alreadyOnCanvas:true,nodeId:source.id,resultId:existing.id,mediaVersionId:existing.mediaVersionId};
  if(service.importing)fail('HOST_BUSY');
  service.importing=true;locked=true;

  const inspected=await inspect(info.file);
  guard();
  if(!inspected||inspected.type!==mediaType||inspected.mime!==r.mime||inspected.size!==r.size||inspected.sha256!==r.sha256)fail('PROVIDER_RESULT_SCOPE');
  const {text:_ignoreText,...cleanMeta}=inspected;
  const stored=await copyVerifiedBlobToRepo(service,info.file,cleanMeta);
  if(stored.copied)copiedBlob={dest:stored.dest,sha256:cleanMeta.sha256};
  service.checkMediaBytes?.(cleanMeta);
  guard();

  const before=service.graph,g=structuredClone(before),n=g.nodes.find(x=>x.id===source.id);
  if(!n||n.kind!==expectedKind)fail('PROJECT_REQUIRED');
  const nowIso=new Date().toISOString(),runMode=isVideo?'provider-video':'provider-image';
  const runId=uid('run'),submissionId=uid('submission'),resultId=uid('result'),mediaVersionId=uid('media');
  const opKey=String(task.operationId||task.taskId);
  const commandId='cmd-provider-'+hash(opKey+'|'+cleanMeta.sha256).slice(0,32);
  const eventId='event-'+hash(opKey+'|succeeded|'+cleanMeta.sha256).slice(0,48);

  let effective;
  try{
   effective=service.core.effectiveInput(g,n);
  }catch{
   effective={prompt:String(task.snapshot?.prompt??''),promptMode:n.payload.promptMode,texts:[],media:[],dependencies:[],errors:[]};
  }
  const capability={
   id:'provider-workbench/generation/1',
   mode:runMode,
   protocol:String(task.snapshot?.protocol??'PROVIDER_OFFICIAL'),
   provider:String(task.snapshot?.provider??'Provider'),
   model:String(task.snapshot?.modelName??task.snapshot?.wireSelector?.wireModelId??'unknown'),
   connectionId:String(task.snapshot?.connectionId??''),
   routingId:String(task.snapshot?.routingId??''),
   operationId:String(task.operationId??''),
   taskId:String(task.taskId??''),
   generationMode:String(task.snapshot?.mode??(isVideo?'TEXT_TO_VIDEO':'TEXT_TO_IMAGE')),
   environment:task.realAPI==='NOT_RUN'?'engineering-fake':'provider'
  };
  const snapshot={
   node:structuredClone(n),
   projectId:g.projectId,
   graphId:g.graphId,
   startGraphRevision:g.revision,
   effective:structuredClone(effective),
   parameters:structuredClone(task.snapshot?.parameters??n.payload.parameters??{}),
   capability,
   scope:{nodeIds:[n.id],automaticDownstream:false},
   command:{commandId,channel:'provider',actor:'local-session-unverified'}
  };
  const canonical=service.core.canonical;
  const snapshotHash=hash(canonical(snapshot));
  const inputFingerprint=/^[a-f0-9]{64}$/.test(task.snapshot?.requestSHA256??'')
   ?task.snapshot.requestSHA256
   :hash(canonical({nodeId:n.id,prompt:effective.prompt,media:effective.media,parameters:snapshot.parameters,capability}));

  g.runs[runId]={
   id:runId,
   projectId:g.projectId,
   graphId:g.graphId,
   nodeId:n.id,
   nodeContentRevision:n.contentRevision,
   startGraphRevision:g.revision,
   mode:runMode,
   snapshot,
   snapshotHash,
   inputFingerprint,
   state:'succeeded',
   submissionId,
   commandId,
   events:[{
    eventId,
    state:'succeeded',
    at:nowIso,
    ignored:false,
    reason:`${capability.provider} (${capability.model}) original result verified locally; manual project save required`
   }],
   resultIds:[resultId],
   createdAt:nowIso
  };

  g.mediaVersions[mediaVersionId]={
   ...cleanMeta,
   resultId,
   name:friendlyName(source,task,info.ext),
   provenance:{
    platform:capability.protocol,
    model:capability.model,
    generationMode:capability.generationMode,
    generatedAt:nowIso,
    originalResultId:resultId,
    originalSha256:cleanMeta.sha256,
    accountScope:capability.connectionId||'local-session',
    executionEnvironment:capability.environment,
    accountBindingVersion:1,
    providerRequestId:typeof task.requestId==='string'?task.requestId.slice(0,200):(typeof task.taskId==='string'?task.taskId.slice(0,200):null),
    portraitAuthorization:'unknown',
    videoAdmission:'not-evaluated'
   }
  };

  g.results[resultId]={
   id:resultId,
   runId,
   producerNodeId:n.id,
   mediaVersionId,
   mode:runMode,
   mediaStatus:'ready',
   viewedAt:nowIso,
   acceptance:{
    at:nowIso,
    mediaVersionId,
    reviewContext:structuredClone(g.reviews[n.id]??[]),
    actor:'local-session-unverified'
   },
   createdAt:nowIso
  };

  const prevSelectedResultId=n.payload.selectedResultId??null;
  n.payload.latestRunId=runId;
  n.payload.previewResultId=resultId;
  n.payload.selectedResultId=resultId;

  for(const e of g.edges.filter(e=>e.source.nodeId===n.id&&e.resolution==='unresolved'&&e.binding.portType===mediaType)){
   e.resolution='resolved';
   e.binding={mode:'pinned',portType:mediaType,mediaRef:{kind:'result',resultId,mediaVersionId}};
   const downstream=g.nodes.find(x=>x.id===e.target.nodeId);
   if(downstream)downstream.contentRevision++;
  }
  if(prevSelectedResultId&&prevSelectedResultId!==resultId&&typeof service.core.impact==='function'){
   service.core.impact(g,[n.id],{
    oldVersion:`${n.contentRevision}:${prevSelectedResultId}`,
    newVersion:`${n.contentRevision}:${resultId}`,
    kind:'upstream-new-version',
    onlyIfRun:false
   },uid);
  }

  g.revision++;
  const auditId=uid('audit'),audit={
   id:auditId,
   type:'provider.event',
   eventId,
   runId,
   resultId,
   mediaVersionId,
   protocol:capability.protocol,
   model:capability.model,
   actor:'provider-result-publisher',
   at:nowIso,
   baseRevision:before.revision,
   committedRevision:g.revision
  };
  g.audit.push(audit);
  service.verifyGraph(g);
  service.appendJournal?.({
   commandId:'event-'+eventId,
   requestHash:hash(canonical({operationId:capability.operationId,taskId:capability.taskId,nodeId:n.id,sha256:cleanMeta.sha256})),
   status:'applied',
   baseRevision:before.revision,
   committedRevision:g.revision,
   auditId
  },audit);
  service.graph=g;
  service.dirty=true;
  committed=true;
  service.host?.refresh?.();
  if(typeof service.repo?.verify==='function')service.issues=await service.repo.verify(g);
  onPublished?.();
  return {imported:true,alreadyOnCanvas:false,nodeId:n.id,resultId,mediaVersionId,runId};
 }catch(err){
  if(!committed&&copiedBlob){
   const referenced=Object.values(service.graph?.mediaVersions??{}).some(m=>m?.sha256===copiedBlob.sha256)||Boolean(service.host?.data?.media?.[copiedBlob.sha256]);
   if(!referenced)await fsp.unlink(copiedBlob.dest).catch(()=>{});
  }
  if(throwOnError)throw err;
  return empty;
 }finally{
  if(locked){
   service.importing=false;
   if(Array.isArray(service.pendingEvents)&&typeof service.receive==='function'){
    for(const event of service.pendingEvents.splice(0))service.receive(event);
   }
  }
 }
}

module.exports={PROTOCOLS,verifiedResultFile,resolveRunnerForTask,findTaskByOperation,friendlyName,publishSavedProviderResult};
