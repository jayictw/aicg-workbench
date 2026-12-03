'use strict';
const path=require('node:path'),crypto=require('node:crypto'),fs=require('node:fs/promises'),{pathToFileURL}=require('node:url'),{hash,error,inspect}=require('./media.cjs');
const services=new WeakMap(),ID=/^[-a-zA-Z0-9]{1,90}$/,MAX_FULL_STUDIO_RECEIPTS=50;
function compactStudioReceipts(rows,projectId,studioId,maxFull=MAX_FULL_STUDIO_RECEIPTS){
 const activeIndices=[];
 for(let i=0;i<rows.length;i++){const r=rows[i];if(r&&r.projectId===projectId&&r.studioId===studioId&&['apply','undo'].includes(r.kind)&&!r.compacted)activeIndices.push(i);}
 const excess=activeIndices.length-maxFull;
 if(excess<=0)return rows;
 const out=[...rows];
 for(let k=0;k<excess;k++){
  const idx=activeIndices[k],r=out[idx];
  out[idx]={requestId:r.requestId,requestHash:r.requestHash,kind:r.kind,studioId:r.studioId,projectId:r.projectId,copyId:r.copyId,baseRevision:r.baseRevision,committedRevision:r.committedRevision,undoTarget:r.undoTarget??null,at:r.at,compacted:true};
 }
 return out;
}
const studioOwner=host=>{const g=host.active().graph;return {libraryId:host.repo.identity.libraryId,copyId:require('./copy-identity.cjs').copyIdForHost(host),projectId:g.projectId,graphId:g.graphId};};
class StudioService{
 constructor(host,{assets,maxFullReceipts=MAX_FULL_STUDIO_RECEIPTS}={}){this.host=host;this.assets=assets;this.maxFullReceipts=maxFullReceipts;this.partialPublications=new Map();this.ready=Promise.all([import(pathToFileURL(path.join(__dirname,'../studio-domain/studio-validation.mjs')).href),import('../shared/studio-provenance.mjs'),import('../studio-domain/spatial-state.mjs'),import('../studio-domain/state.mjs')]).then(([v,p,sp,state])=>{this.validator=v;this.provenance=p;this.spatial=sp;this.defaultStage=state.defaultStage;});}
 static forHost(host){if(!services.has(host))services.set(host,new StudioService(host));return services.get(host);}
 scope(q){const owner=studioOwner(this.host);if(!q||!ID.test(q.studioId)||!this.provenance.sameStudioOwner(owner,q.owner))throw error('STUDIO_SCOPE','攝影棚不屬於目前項目／副本，未改動資料');return owner;}
 record(q){
  const owner=this.scope(q),row=this.host.data.business.workspace.canvasStudios?.[owner.projectId]?.[q.studioId];
  if(row){
   if(row.version!==1||!Number.isSafeInteger(row.revision)||row.revision<1)throw error('STUDIO_RECORD','場景記錄版本不支援，原資料保留');
   if(row.scene){
    this.validator.validScene(row.scene);
    if(row.scene.version===3){
     if(row.scene.people.sceneId!==q.studioId)throw error('STUDIO_SCOPE','人物所屬場景不符');
     if((row.scene.props??[]).some(p=>p.sceneId!==q.studioId))throw error('STUDIO_SCOPE','道具所屬場景不符');
    }
   }
  }
  const lastId=row?.lastReceiptId??row?.history?.at(-1)?.requestId;
  return {owner,studioId:q.studioId,sceneRevision:row?.revision??0,scene:structuredClone(row?.scene??null),graphRevision:this.host.active().graph.revision,assetRevision:this.assetFacade()?.read?.().revision,dirty:this.host.isDirty(),spatialContract:this.spatial.spatialContract,peopleStatus:this.referenceStatus(row?.scene),propsStatus:this.propReferenceStatus(row?.scene),personMaterials:this.materials(),receipt:lastId?{requestId:lastId}:undefined};
 }
 writable(){const active=this.host.active();if(active.closed)throw error('STUDIO_CLOSED','工程已關閉，未修改資料');active.requireWritable();return active;}
 assetFacade(){return this.assets??this.host.assets??require('./studio-material-adapter.cjs').StudioMaterialAdapter.forHost(this.host);}
 async read(q){await this.ready;return this.record(q);}
 prior(q,kind){if(!ID.test(q.requestId))throw error('STUDIO_REQUEST_ID','請求識別不合法');const {pngBytes,...fields}=q;const requestHash=hash(this.host.core.canonical(fields)),old=this.host.data.business.workspace.canvasStudioReceipts?.find(r=>r.requestId===q.requestId);if(old&&old.requestHash!==requestHash)throw error('IDEMPOTENCY_CONFLICT','請求識別已綁定其他操作');if(old&&old.kind!==kind)throw error('IDEMPOTENCY_CONFLICT','請求識別已用於其他操作');return {old,requestHash};}
 materials(){const s=this.host.active(),g=s.graph,rows=[];for(const n of g.nodes){try{const source=this.host.edit.sourceFor(g,n.id),m=g.mediaVersions[source.mediaVersionId];if(m?.type!=='image')continue;let available=true;try{s.checkMediaBytes(m);}catch{available=false;}rows.push({assetNodeId:n.id,mediaVersionId:source.mediaVersionId,sha256:m.sha256,name:n.label,available});}catch{}}return rows;}
 binding(ref){const s=this.host.active(),g=s.graph,n=g.nodes.find(n=>n.id===ref.assetNodeId),m=g.mediaVersions[ref.mediaVersionId],owned=new Set([n?.payload.mediaVersionId,...(n?.payload.versions??[]).map(v=>v.mediaVersionId),...Object.values(g.results).filter(r=>r.producerNodeId===ref.assetNodeId).map(r=>r.mediaVersionId)]);if(!n||!owned.has(ref.mediaVersionId)||m?.type!=='image'||m.sha256!==ref.sha256)throw error('STUDIO_REFERENCE','人物固定素材身份／版本已失效');s.checkMediaBytes(m);}
 itemReferenceStatus(items,idKey,unavailableMessage){
  return (items??[]).map(item=>{
   if(!item.materialRef)return {[idKey]:item.id,available:true,kind:'builtin'};
   try{this.binding(item.materialRef);return {[idKey]:item.id,available:true,kind:'fixed-image-reference'};}
   catch{return {[idKey]:item.id,available:false,kind:'fixed-image-reference',code:'STUDIO_REFERENCE_UNAVAILABLE',message:unavailableMessage};}
  });
 }
 referenceStatus(scene){return this.itemReferenceStatus(scene?.people?.persons,'personId','人物參考圖缺失或損壞；固定身份、坐標與預期版本保留，未改用其他素材。');}
 propReferenceStatus(scene){return this.itemReferenceStatus(scene?.props,'propId','道具參考圖缺失或損壞；固定身份、坐標與預期版本保留，未改用其他素材。');}
 validateScene(q,current,scene,{restoredScene=null}={}){
  this.validator.validScene(scene);
  this.spatial.assertPersonCapacity(scene);
  this.spatial.assertPropCapacity(scene);
  if(scene.subject.kind!=='builtin'||scene.backdrop.mode!=='color'||scene.backdrop.lighting)throw error('STUDIO_SOURCE_UNAVAILABLE','此入口不改寫未綁定 GLB／HDR 來源');
  if(scene.version===3){
   if(scene.people.sceneId!==q.studioId)throw error('STUDIO_SCOPE','人物所屬場景不符');
   const sameRef=(a,b)=>a&&b&&['assetNodeId','mediaVersionId','sha256'].every(k=>a[k]===b[k]);
   const checkPinnedRefs=(items,priorItems,restoredItems,scopeMessage)=>{
    for(const item of items??[]){
     if(scopeMessage&&item.sceneId!==q.studioId)throw error('STUDIO_SCOPE',scopeMessage);
     const prior=priorItems?.find(v=>v.id===item.id);
     const restored=restoredItems?.find(v=>v.id===item.id);
     if(item.materialRef&&!sameRef(prior?.materialRef,item.materialRef)&&!sameRef(restored?.materialRef,item.materialRef))this.binding(item.materialRef);
    }
   };
   checkPinnedRefs(scene.people.persons,current.scene?.people?.persons,restoredScene?.people?.persons,null);
   checkPinnedRefs(scene.props,current.scene?.props,restoredScene?.props,'道具所屬場景不符');
  }
 }
 async apply(q,{guard=()=>{}}={}){await this.ready;const current=this.record(q),{old,requestHash}=this.prior(q,'apply');if(old)return {...current,receipt:structuredClone(old)};if(q.expectedSceneRevision!==current.sceneRevision)throw error('STUDIO_REVISION_CONFLICT','構圖已被修改，請重新讀取');this.validateScene(q,current,q.scene);guard();this.writable();return this.commit(q,current,structuredClone(q.scene),'apply',requestHash);}
 async mutate(q,{guard=()=>{}}={}){await this.ready;const current=this.record(q),{old,requestHash}=this.prior(q,'apply');if(old)return {...current,receipt:structuredClone(old)};if(q.expectedSceneRevision!==current.sceneRevision)throw error('STUDIO_REVISION_CONFLICT','構圖已被修改，請重新讀取');const initial=current.scene??{...this.defaultStage(),subject:{kind:'builtin',id:'person'}},scene=this.spatial.spatialOperations(initial,q.studioId,q.operations);this.validateScene(q,current,scene);guard();this.writable();return this.commit(q,current,scene,'apply',requestHash);}
 commit(q,current,scene,kind,requestHash,undoTarget){if(scene){this.spatial.assertPersonCapacity(scene);this.spatial.assertPropCapacity(scene);}this.writable();const h=this.host,w=h.data.business.workspace,records=w.canvasStudios??{},existing=records[current.owner.projectId]?.[q.studioId];const revision=current.sceneRevision+1,receipt={requestId:q.requestId,requestHash,kind,studioId:q.studioId,projectId:current.owner.projectId,copyId:current.owner.copyId,baseRevision:current.sceneRevision,committedRevision:revision,beforeScene:structuredClone(current.scene),afterScene:structuredClone(scene),undoTarget:undoTarget??null,at:new Date().toISOString()};const nextStudio={...(existing??{}),version:1,revision,scene,lastReceiptId:receipt.requestId};delete nextStudio.history;const canvasStudios={...records,[current.owner.projectId]:{...records[current.owner.projectId],[q.studioId]:nextStudio}},canvasStudioReceipts=compactStudioReceipts([...(w.canvasStudioReceipts??[]),receipt],current.owner.projectId,q.studioId,this.maxFullReceipts);this.workspaceBudget({...w,canvasStudios,canvasStudioReceipts});w.canvasStudios=canvasStudios;w.canvasStudioReceipts=canvasStudioReceipts;h.data.editRevision++;return {...this.record(q),receipt:structuredClone(receipt)};}
 workspaceBudget(workspace){const h=this.host,data={...h.data,editRevision:h.data.editRevision+1,business:{...h.data.business,workspace}};h.validateRoot(data);}
 appendReceipt(receipt){const w=this.host.data.business.workspace,rows=[...(w.canvasStudioReceipts??[]),receipt];this.workspaceBudget({...w,canvasStudioReceipts:rows});w.canvasStudioReceipts=rows;this.host.data.editRevision++;}
 async undo(q,{guard=()=>{}}={}){await this.ready;const current=this.record(q),{old,requestHash}=this.prior(q,'undo');if(old)return {...current,receipt:structuredClone(old)};const target=this.host.data.business.workspace.canvasStudioReceipts?.find(r=>r.requestId===q.targetRequestId);if(target?.compacted)throw error('STUDIO_UNDO_COMPACTED','此早期動作紀錄已壓縮；原冪等回執保留但不再支援撤銷');if(q.expectedSceneRevision!==current.sceneRevision||!target||!['apply','undo'].includes(target.kind)||target.projectId!==current.owner.projectId||target.studioId!==q.studioId||target.copyId!==current.owner.copyId||[current.scene,target.beforeScene,target.afterScene].some(v=>v?.version!==3)&&target.committedRevision!==current.sceneRevision)throw error('STUDIO_UNDO_CONFLICT','原動作或場景版本不符');let scene;try{scene=this.spatial.revertSpatial(current.scene,target.beforeScene,target.afterScene);}catch{throw error('STUDIO_UNDO_CONFLICT','原動作涉及的欄位已有新值，不能覆寫');}if(scene)this.validateScene(q,current,scene,{restoredScene:target.beforeScene});guard();this.writable();return this.commit(q,current,scene,'undo',requestHash,target.requestId);}
 async query(q){await this.ready;this.scope(q);const partial=this.partialPublications.get(q.requestId);if(partial&&(partial.projectId!==q.owner.projectId||partial.studioId!==q.studioId||partial.copyId!==q.owner.copyId))throw error('STUDIO_SCOPE','回執不屬於目前攝影棚範圍');const r=partial??this.host.data.business.workspace.canvasStudioReceipts?.find(r=>r.requestId===q.requestId&&r.projectId===q.owner.projectId&&r.studioId===q.studioId);if(r)return structuredClone(r);const assets=this.assetFacade();if(assets?.canonicalImportPlacesNode){const known=assets.queryStudioPublication({requestId:this.nativeRequest(q).requestId,projectId:q.owner.projectId,graphId:q.owner.graphId,studioId:q.studioId});if(known.status!=='not-found')return {kind:'publish',status:known.status,requestId:q.requestId,publication:known};}return {status:'not-found',requestId:q.requestId};}
 async publishLegacy(q){await this.ready;const current=this.record(q),{old,requestHash}=this.prior(q,'publish');if(old){if(old.status==='partial')throw error('STUDIO_PUBLISH_PARTIAL','PNG 已存入素材庫但尚未放到畫布；原請求與素材版本回執已保留，可返回素材庫定位。');return structuredClone(old.publication);}this.spatial.assertPersonCapacity(current.scene);this.spatial.assertPropCapacity(current.scene);this.writable();if(this.partialPublications.has(q.requestId)){const partial=this.partialPublications.get(q.requestId);if(partial.projectId!==q.owner.projectId||partial.studioId!==q.studioId||partial.copyId!==q.owner.copyId||partial.requestHash!==requestHash)throw error('IDEMPOTENCY_CONFLICT','請求識別已綁定其他攝影棚');throw error('STUDIO_PUBLISH_PARTIAL','PNG 已在素材庫，原請求回執保留；目前工程不可寫或尚未放到畫布。');}if(q.expectedSceneRevision!==current.sceneRevision||q.expectedGraphRevision!==current.graphRevision||!current.scene)throw error('STUDIO_REVISION_CONFLICT','構圖或畫布版本已變更，未提交新素材');if(q.usage!=='studio'||typeof q.name!=='string'||!q.name.trim()||q.name.length>160)throw error('STUDIO_PUBLISH_SCHEMA','素材提交格式不合法');const bytes=Buffer.from(q.pngBytes??[]);if(bytes.length<24||bytes.length>16*1024*1024||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||hash(bytes)!==q.pngSha256)throw error('STUDIO_PNG_HASH','PNG 原始位元組不符');const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);try{await this.provenance.validateStudioSource({...q,sceneRevision:current.sceneRevision,scene:current.scene,width,height});}catch(e){throw error('STUDIO_SOURCE_INVALID',e.message);}const assets=this.assetFacade();if(!assets?.publishStudioPng||!assets?.place)throw error('STUDIO_ASSET_ADAPTER_REQUIRED','正式素材服務尚未接通；構圖已保留，未建立假素材');
  const guard=()=>{this.writable();const now=this.record(q);if(now.sceneRevision!==current.sceneRevision||now.graphRevision!==current.graphRevision)throw error('STUDIO_REVISION_CONFLICT','提交期間構圖／畫布已變更');};guard();const imported=await assets.publishStudioPng({requestId:q.requestId+'-import',expectedAssetRevision:q.expectedAssetRevision,projectId:current.owner.projectId,graphId:current.owner.graphId,studioId:q.studioId,expectedSceneRevision:current.sceneRevision,pngBytes:bytes,pngSha256:q.pngSha256,sourceJson:q.sourceJson,sourceSha256:q.sourceSha256,label:q.name},{guard});const assetId=imported.assetId??imported.asset?.id,versionId=imported.versionId??imported.asset?.versionId;let placed;try{if(!assetId||!versionId)throw Error('STUDIO_ASSET_REPLY');guard();placed=await assets.place({requestId:q.requestId+'-place',expectedAssetRevision:assets.read().revision,expectedGraphRevision:current.graphRevision,assetId,versionId,position:{x:120,y:120}});this.scope(q);this.writable();if(!(placed.nodeId??placed.createdIds?.[0]))throw Error('STUDIO_PLACE_REPLY');}catch(e){const partial={kind:'publish',status:'partial',requestId:q.requestId,requestHash,studioId:q.studioId,projectId:current.owner.projectId,copyId:current.owner.copyId,publication:{assetId,versionId,nodeId:placed?.nodeId??placed?.createdIds?.[0],placementAcknowledged:!!(placed?.nodeId??placed?.createdIds?.[0]),receiptId:q.requestId}};this.partialPublications.set(q.requestId,partial);const active=this.host.services.get(current.owner.projectId);if(active&&this.host.activeProjectId===current.owner.projectId&&!active.closed&&!active.readOnly){const w=this.host.data.business.workspace;try{this.appendReceipt(partial);}catch(e){if(e.code!=='WORKSPACE_SIZE')throw e;}}throw error('STUDIO_PUBLISH_PARTIAL',partial.publication.placementAcknowledged?'PNG 與畫布放置已回覆，但工程確認未完成；原回執已保留，請先查回執，勿重複放置。':'PNG 已存入素材庫，但尚未完成放到畫布；原請求與素材版本回執已保留，可返回素材庫定位。');}const publication={assetId,versionId,nodeId:placed.nodeId??placed.createdIds?.[0],receiptId:q.requestId,message:'攝影棚 PNG 已存入素材庫；目前畫布仍須手動保存。'};const w=this.host.data.business.workspace;this.appendReceipt({kind:'publish',requestId:q.requestId,requestHash,studioId:q.studioId,projectId:current.owner.projectId,copyId:current.owner.copyId,publication});return publication;
 }
 nativeRequest(q){return {requestId:'studio-png-'+hash(this.host.core.canonical({owner:q.owner,requestId:q.requestId})).slice(0,40),expectedAssetRevision:q.expectedAssetRevision,expectedGraphRevision:q.expectedGraphRevision,projectId:q.owner.projectId,graphId:q.owner.graphId,studioId:q.studioId,expectedSceneRevision:q.expectedSceneRevision,pngBytes:q.pngBytes,pngSha256:q.pngSha256,sourceJson:q.sourceJson,sourceSha256:q.sourceSha256,label:q.name};}
 verifyNativePublication(q,p){const s=this.host.active(),r=p?.canonicalCommandId&&s.queryCommand(p.canonicalCommandId),node=s.graph.nodes.find(n=>n.id===p?.nodeId),m=s.graph.mediaVersions[p?.versionId];if(!p?.placed||r?.status!=='applied'||!r.createdIds?.includes(p.nodeId)||r.committedRevision!==p.committedGraphRevision||!s.graph.operations[p.canonicalCommandId]||node?.kind!=='asset.image'||node.payload.assetId!==p.assetId||node.payload.mediaVersionId!==p.versionId||m?.sha256!==q.pngSha256||p.studioSource?.sourceJson!==q.sourceJson||p.studioSource?.sourceSha256!==q.sourceSha256)throw error('STUDIO_PUBLISH_PARTIAL','原素材命令已回覆，但目前節點／版本確認未完成，未重複放置。');s.checkMediaBytes(m);return p;}
 rememberNativePartial(q,requestHash,p){const partial={kind:'publish',status:'partial',requestId:q.requestId,requestHash,studioId:q.studioId,projectId:q.owner.projectId,copyId:q.owner.copyId,publication:structuredClone(p??{})};this.partialPublications.set(q.requestId,partial);const s=this.host.services.get(q.owner.projectId);if(s&&!s.closed&&!s.readOnly&&this.host.activeProjectId===q.owner.projectId){const w=this.host.data.business.workspace;if(!w.canvasStudioReceipts?.some(r=>r.requestId===q.requestId)){try{this.appendReceipt(partial);}catch(e){if(e.code!=='WORKSPACE_SIZE')throw e;}}}}
 async publish(q,options={}){
  const assets=this.assetFacade();if(!assets?.canonicalImportPlacesNode){options.guard?.();return this.publishLegacy(q);}
  await this.ready;const current=this.record(q);const {old,requestHash}=this.prior(q,'publish');if(old){if(old.status==='partial')throw error('STUDIO_PUBLISH_PARTIAL','原素材回執保留，請先查閱原節點／版本，不重複匯入。');return structuredClone(old.publication);}
  if(q.usage!=='studio'||typeof q.name!=='string'||!q.name.trim()||q.name.length>160)throw error('STUDIO_PUBLISH_SCHEMA','素材提交格式不合法');
  const req=this.nativeRequest(q),known=assets.lookupStudioPublication(req);if(known.status==='not-found'){this.spatial.assertPersonCapacity(current.scene);this.spatial.assertPropCapacity(current.scene);} // Receipt before stale scene/graph CAS.
  if(known.status!=='not-found'&&!known.placed){this.rememberNativePartial(q,requestHash,known);throw error('STUDIO_PUBLISH_PARTIAL',known.message??'原素材回執已存在，但畫布狀態未確認。');}
  const guard=()=>{options.guard?.();this.writable();const now=this.record(q);if(now.sceneRevision!==q.expectedSceneRevision||now.graphRevision!==q.expectedGraphRevision)throw error('STUDIO_REVISION_CONFLICT','構圖／畫布基準已改變');};
  let imported=known.status!=='not-found'?known:undefined;
  try{
   imported=await assets.publishStudioPng(req,{guard});this.scope(q);this.writable();this.verifyNativePublication(q,imported);
   // Canonical asset.import already created exactly this node. Never issue a second place.
   const publication={...imported,receiptId:q.requestId,message:'攝影棚 PNG 已加入正式素材及目前畫布；工程仍須手動保存。'};this.partialPublications.delete(q.requestId);
   const w=this.host.data.business.workspace;w.canvasStudioReceipts=[...(w.canvasStudioReceipts??[]),{kind:'publish',requestId:q.requestId,requestHash,studioId:q.studioId,projectId:q.owner.projectId,copyId:q.owner.copyId,publication}];this.host.data.editRevision++;return publication;
  }catch(e){if(imported||e.publication){this.rememberNativePartial(q,requestHash,imported??e.publication);throw Object.assign(error('STUDIO_PUBLISH_PARTIAL','原素材匯入已回覆；請查原節點／版本回執，未重複匯入或放置。'),{publication:imported??e.publication});}throw e;}
 }
}
// Safety scan representation only: keep the original IPC request and all publish validation intact.
// Existing Buffer scanning examines decoded content; iterating numeric byte properties exhausts the object budget.
function studioPublishSafetyView(q){const bytes=q?.pngBytes;if(!(bytes instanceof Uint8Array)||bytes.length<24||bytes.length>16*1024*1024||Buffer.from(bytes.subarray(0,8)).toString('hex')!=='89504e470d0a1a0a')return q;return {...q,pngBytes:Buffer.from(bytes)};}
module.exports={StudioService,studioOwner,studioPublishSafetyView,compactStudioReceipts,MAX_FULL_STUDIO_RECEIPTS};
