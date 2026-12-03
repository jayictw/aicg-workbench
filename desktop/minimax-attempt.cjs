'use strict';
const path=require('node:path'),crypto=require('node:crypto'),fs=require('node:fs');
const {BytePlusJournal}=require('./byteplus-journal.cjs'),{prepare}=require('./minimax-provider.cjs');
const {RequestConfirmations}=require('./api-request-guard.cjs'),{canonical}=require('./live-policy.cjs'),secrets=require('./secret-policy.cjs');
const hash=v=>crypto.createHash('sha256').update(canonical(v)).digest('hex'),fail=code=>{throw Object.assign(Error(code),{code});};
const scope=c=>({connectionId:c.connectionId,providerId:c.providerId,baseUrl:c.baseUrl,protocolId:c.protocolId,protocolVersion:c.protocolVersion,region:c.region,authType:c.authType});
class MiniMaxAttempt{
 constructor({root,identity,provider,authorize,readAsset,inspectAsset,onUpdate}){this.root=root;this.identity=structuredClone(identity);this.journal=Object.assign(Object.create(BytePlusJournal.prototype),{root:path.resolve(root),file:path.join(path.resolve(root),'byteplus-attempts.json'),identity:this.identity,data:{version:1,identity:this.identity,attempts:{}},failed:false});this.withJournal(()=>{let changed=false;for(const a of Object.values(this.journal.data.attempts))if(a.state==='reserved'){a.state='cancelled-before-send';a.reason='process-reopened-before-dispatch-no-confirmation-revival';changed=true;}if(changed)this.journal.write();});this.provider=provider;this.authorize=authorize;this.onUpdate=onUpdate??(()=>{});this.ports={readAsset,inspectAsset};this.previews=new Map();this.activeTasks=new Set();}
 acquireJournal(){
  for(let p=path.resolve(this.root);;p=path.dirname(p)){if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())fail('MINIMAX_PERSISTENCE_BLOCKED');if(path.dirname(p)===p)break;}
  fs.mkdirSync(this.root,{recursive:true});const file=path.join(this.root,'minimax-journal-lock.sqlite');if(fs.existsSync(file)){const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)fail('MINIMAX_PERSISTENCE_BLOCKED');}
  let db;try{db=new(require('node:sqlite').DatabaseSync)(file);db.exec('PRAGMA busy_timeout=1000; BEGIN IMMEDIATE;');}catch(e){db?.close();fail(e.errcode===5?'ONE_TASK_AT_A_TIME':'MINIMAX_PERSISTENCE_BLOCKED');}
  return ()=>{try{db.exec('ROLLBACK;');}finally{db.close();}};
 }
 readJournal(){
  for(let p=path.resolve(this.root);;p=path.dirname(p)){if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())fail('MINIMAX_PERSISTENCE_BLOCKED');if(path.dirname(p)===p)break;}
  if(!fs.existsSync(this.journal.file))return {version:1,identity:structuredClone(this.identity),attempts:{}};
  try{const s=fs.lstatSync(this.journal.file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>16*1024*1024)fail('MINIMAX_PERSISTENCE_BLOCKED');const data=JSON.parse(fs.readFileSync(this.journal.file,'utf8'));if(data.version!==1||canonical(data.identity)!==canonical(this.identity)||!data.attempts||typeof data.attempts!=='object'||Array.isArray(data.attempts))fail('MINIMAX_PERSISTENCE_BLOCKED');
   for(const [id,a]of Object.entries(data.attempts))if(!a||id!==a.operationId||!['reserved','dispatching','queued','succeeded','failed','submissionUnknown','cancelled-before-send'].includes(a.state)||!['provider','engineering-fake'].includes(a.environment)||!/^[-a-zA-Z0-9]{1,90}$/.test(id)||!Number.isSafeInteger(a.submissions)||a.submissions<0||a.submissions>1||!/^[a-f0-9]{64}$/.test(a.digest))fail('MINIMAX_PERSISTENCE_BLOCKED');for(const a of Object.values(data.attempts))if(a.plan?.summary?.protocol!=='MINIMAX_OFFICIAL'||a.plan.summary.requestSHA256!==a.digest||!['IMAGE','VIDEO'].includes(a.plan.mediaKind)||!a.owner||!['libraryId','projectId','graphId','nodeId'].every(k=>typeof a.owner[k]==='string'&&a.owner[k]))fail('MINIMAX_PERSISTENCE_BLOCKED');return data;
  }catch{fail('MINIMAX_PERSISTENCE_BLOCKED');}
 }
 // Keep the existing Journal format/methods, but do not run its crash recovery
 // over another task/process's live dispatch whenever this connection reloads.
 refresh(){if(this.journal.failed)fail('MINIMAX_PERSISTENCE_BLOCKED');this.journal.data=this.readJournal();}
 withJournal(action){const release=this.acquireJournal();try{this.refresh();return action();}finally{release();}}
 change(operationId,patch){const row=this.withJournal(()=>{const current=this.journal.query(operationId);return current.result?current:this.journal.change(operationId,patch);});this.onUpdate(this.view(row),row.owner);return row;}
 taskKey(owner){return hash({libraryId:owner.libraryId,projectId:owner.projectId,graphId:owner.graphId,nodeId:owner.nodeId});}
 async preview(config,req,context,defaults){
  this.withJournal(()=>{});
  if(!context?.owner)return {ok:false,code:'PROJECT_REQUIRED'};const key=this.taskKey(context.owner);if(this.activeTasks.has(key))return {ok:false,code:'ONE_TASK_AT_A_TIME'};for(const [token,p]of this.previews)if(this.taskKey(p.owner)===key)this.previews.delete(token);
  const prepared=await prepare(config,req,context,defaults,{...this.ports,readAsset:asset=>{const a=context.assets.find(a=>a.assetId===asset.assetId&&a.url===asset.url);if(!a)fail('INPUT_REFERENCE_MISSING');return this.ports.readAsset({...asset,version:a.version,sha256:a.sha256},context);}});if(!prepared.ok)return prepared;
  const p=prepared.plan,binding={routingId:p.routingId,connectionId:p.connectionId,configRevision:p.configRevision,routingRevision:p.routingRevision,connectionRevision:p.connectionRevision,credentialEpoch:await this.provider.binding()},versions=Object.fromEntries(prepared.images.map(a=>[a.assetId,context.owner.graphRevision]));
  const confirmations=new RequestConfirmations(),token=confirmations.preview(prepared,versions,binding);this.previews.set(token,{prepared,binding,versions,confirmations,contextHash:hash(context),configHash:hash(config),serviceRevision:this.currentRevision?.(),owner:structuredClone(context.owner),createdAt:Date.now(),connectionScope:scope(config.connections.find(c=>c.connectionId===p.connectionId))});
  return {ok:true,previewId:token,summary:{...prepared.summary,executionEnvironment:this.provider.injected?'ENGINEERING_MOCK_WIRE':'NATIVE_CONFIRMATION_REQUIRED'}};
 }
 validateCurrent(p,config,context){if(hash(config)!==p.configHash||hash(context)!==p.contextHash||this.currentConfig&&hash(this.currentConfig())!==p.configHash||this.currentContext&&hash(this.currentContext(p.owner))!==p.contextHash||this.currentRevision&&this.currentRevision()!==p.serviceRevision)fail('PREVIEW_STALE');}
 async submit(req,config,context){
  if(!req||Object.keys(req).some(k=>k!=='previewId'))fail('UI_FIELD_UNSUPPORTED');const p=this.previews.get(req.previewId);this.previews.delete(req.previewId);
  if(!p||this.activeTasks.has(this.taskKey(p.owner))||Date.now()-p.createdAt>300000)fail('PREVIEW_STALE');this.validateCurrent(p,config,context);
  if(this.journal.failed)fail('MINIMAX_PERSISTENCE_BLOCKED');this.assertTask?.(p.owner);this.provider.assertDispatchEnabled();const key=this.taskKey(p.owner);this.activeTasks.add(key);
  try{if(await this.authorize(p.prepared.summary)!==true)fail('MINIMAX_CONFIRMATION_CANCELLED');this.validateCurrent(p,config,context);
   const binding={...p.binding,credentialEpoch:await this.provider.binding()};p.confirmations.consume(req.previewId,p.prepared,p.versions,binding);this.validateCurrent(p,config,context);this.provider.assertDispatchEnabled();
   const operationId='minimax-'+crypto.randomUUID(),plan={summary:{...p.prepared.summary,submittedAt:this.provider.clock()},connectionScope:p.connectionScope,mediaKind:p.prepared.plan.mediaKind};secrets.assertSafe(plan);
   // Persist the existing shared task projection BEFORE any dispatch fact/POST.
   // A crash between this projection and Journal reservation remains safely pending.
   this.onUpdate(this.view({operationId,taskId:null,state:'dispatching',plan,environment:this.provider.injected?'engineering-fake':'provider',createdAt:new Date().toISOString()}),p.owner);
   this.withJournal(()=>{this.journal.reserve({operationId,owner:p.owner,environment:this.provider.injected?'engineering-fake':'provider',digest:p.prepared.summary.requestSHA256,plan});this.journal.dispatch(operationId);});
   let r;try{r=await this.provider.submit(p.prepared,p.binding.credentialEpoch,()=>this.validateCurrent(p,config,context));this.change(operationId,{state:'queued',taskId:r.taskId,diagnostics:r,remoteStatus:r.remoteStatus,updatedAt:Date.now()});}
   catch(e){if(this.journal.failed)return {...this.view({operationId,taskId:null,state:'submissionUnknown',plan,environment:this.provider.injected?'engineering-fake':'provider',createdAt:new Date().toISOString()}),status:'PERSISTENCE_BLOCKED',diagnostic:'提交事实未可靠保存；保留原记录，禁止重新 POST。'};
    const definitive=['MINIMAX_REJECTED','MINIMAX_IMAGE_REJECTED'].includes(e.code)||e.code==='MINIMAX_HTTP'&&[400,401,402,403,404,422,429].includes(e.httpStatus);this.change(operationId,{state:definitive?'failed':'submissionUnknown',diagnostics:this.error(e),remoteStatus:null});return this.view(this.journal.query(operationId));}
   await this.acceptResult(operationId,r);return this.view(this.journal.query(operationId));
  }finally{this.activeTasks.delete(key);}
 }
 error(e){return {code:/^MINIMAX_[A-Z_]+$/.test(e?.code??'')?e.code:'MINIMAX_FAILED',httpStatus:Number.isInteger(e?.httpStatus)?e.httpStatus:null,providerCode:e?.providerCode??null,requestId:e?.requestId??null};}
 async acceptResult(operationId,r){
  const a=this.withJournal(()=>this.journal.query(operationId));if(a.result)return;if(['failed','cancelled','incomplete','requires_action','requires_continuation'].includes(r.remoteStatus)){this.change(operationId,{state:'failed',downloadPending:false});return;}
  if(r.hasOutput){try{const result=await this.provider.download(a.taskId,path.join(this.root,'results'),a.plan.mediaKind,{...a.plan.summary.parameters,...(['FIRST_FRAME','FIRST_LAST_FRAME'].includes(a.plan.summary.mode)?{inputAspectRatio:a.plan.summary.images[0].width/a.plan.summary.images[0].height}:{})});this.change(operationId,{state:'succeeded',result,downloadPending:false});}
   catch(e){if(this.journal.failed)throw e;const err=this.error(e);this.change(operationId,{downloadPending:true,diagnostics:{...a.diagnostics,...err,httpStatus:err.httpStatus??a.diagnostics?.httpStatus??null,requestId:err.requestId??a.diagnostics?.requestId??null}});}}
 }
 view(a){
  const status=a.result?'COMPLETED':a.state==='cancelled-before-send'?'CANCELLED':a.downloadPending?'DOWNLOAD_PENDING':a.state==='queued'?'ACCEPTED':a.state==='failed'?'FAILED':a.state==='succeeded'?'COMPLETED':'SUBMISSION_UNKNOWN';
  return secrets.assertSafe({operationId:a.operationId,taskId:a.taskId,status,updatedAt:a.updatedAt??Date.parse(a.createdAt),remoteStatus:a.remoteStatus??null,snapshot:structuredClone(a.plan.summary),result:a.result??null,...a.diagnostics,automaticRetry:false,realAPI:a.environment==='engineering-fake'?'NOT_RUN':'UNVERIFIED',taskIdKind:a.plan.mediaKind==='IMAGE'?'LOCAL_RESULT_REFERENCE':'REMOTE_TASK_ID',diagnostic:status==='COMPLETED'?'MiniMax 结果已解码核验并保存；原任务及快照已保留。':status==='SUBMISSION_UNKNOWN'?'提交结果未知；保留原操作，禁止重新 POST。':status==='DOWNLOAD_PENDING'?'原操作已保存，结果尚未验证；视频仅查询原 task_id，图片不重新提交。':status==='FAILED'?'MiniMax 原任务未成功或审核拒绝；请查看错误详情。':a.plan.mediaKind==='IMAGE'?'同步图片记录已保存；没有远程任务查询，不重新 POST。':'原 task_id 已保存；恢复仅查询原 ID，不重新 POST。'});
 }
 list(owner){return this.withJournal(()=>Object.values(this.journal.data.attempts).filter(a=>!owner||['libraryId','projectId','graphId','nodeId'].every(k=>a.owner[k]===owner[k])).map(a=>this.view(a)));}
 hasPendingTask(owner){
  return Object.values(this.readJournal().attempts).some(a=>['libraryId','projectId','graphId','nodeId'].every(k=>a.owner?.[k]===owner[k])&&(['reserved','dispatching','queued','submissionUnknown'].includes(a.state)||a.downloadPending));
 }
 async recover(operationId,config,context){
  return this.recoverCurrent(operationId,config,context);
 }
 async recoverCurrent(operationId,config,context){
  const a=this.withJournal(()=>this.journal.query(operationId));if(a.state==='not-found')fail('MINIMAX_OPERATION_MISSING');
  if(['libraryId','projectId','graphId','nodeId'].some(k=>a.owner[k]!==context?.owner?.[k]))fail('MINIMAX_RECOVERY_SCOPE');
  const c=config.connections.find(c=>c.connectionId===a.plan.summary.connectionId),p=config.providers.find(p=>p.providerId===c?.providerId);
  if(!c||c.archivedAt||canonical(scope(c))!==canonical(a.plan.connectionScope)||p?.kind!=='ORIGINAL'||p.archivedAt)fail('MINIMAX_RECOVERY_SCOPE');
  if(a.plan.mediaKind==='IMAGE'||!a.taskId||a.result||a.state==='failed'||a.state==='cancelled-before-send')return this.view(a);
  const key=this.taskKey(context.owner);if(this.activeTasks.has(key))fail('ONE_TASK_AT_A_TIME');this.activeTasks.add(key);
  try{let remote;try{remote=await this.provider.query(a.taskId,a.plan.summary);}catch(e){this.change(operationId,{diagnostics:{...a.diagnostics,...this.error(e)}});return this.view(this.journal.query(operationId));}
   this.change(operationId,{state:remote.remoteStatus==='pending'?'queued':a.state,remoteStatus:remote.remoteStatus,diagnostics:remote,updatedAt:Date.now()});await this.acceptResult(operationId,remote);return this.view(this.journal.query(operationId));
  }finally{this.activeTasks.delete(key);}
 }
 dismissSyncDownload(operationId,config,context){
  const a=this.withJournal(()=>this.journal.query(operationId));if(a.state==='not-found')fail('MINIMAX_OPERATION_MISSING');
  if(['libraryId','projectId','graphId','nodeId'].some(k=>a.owner[k]!==context?.owner?.[k]))fail('MINIMAX_RECOVERY_SCOPE');
  const c=config.connections.find(c=>c.connectionId===a.plan.summary.connectionId),p=config.providers.find(p=>p.providerId===c?.providerId);
  if(!c||c.archivedAt||canonical(scope(c))!==canonical(a.plan.connectionScope)||p?.kind!=='ORIGINAL'||p.archivedAt)fail('MINIMAX_RECOVERY_SCOPE');
  if(a.plan.mediaKind!=='IMAGE'||!a.downloadPending||a.result||a.state!=='queued')fail('SYNC_DISMISS_NOT_ALLOWED');
  const row=this.change(operationId,{state:'failed',downloadPending:false,updatedAt:Date.now()});
  return this.view(row);
 }
}
module.exports={MiniMaxAttempt};
