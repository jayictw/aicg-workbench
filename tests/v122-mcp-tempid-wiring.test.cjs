'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const zlib=require('node:zlib');
const {UnifiedService,ProjectService}=require('../desktop/unified-service.cjs');
const {CanvasService:BaseCanvasService}=require('../desktop/service-v5.cjs');
const {CanvasContext}=require('../desktop/canvas-context.cjs');
const {R3Broker}=require('../desktop/r3-broker.cjs');
const {overlap,bounds}=require('../shared/initial-layout.cjs');

class TestProjectService extends ProjectService {
 async init(){
  fs.mkdirSync(this.repo.root,{recursive:true});
  this.lockOwned=false;
  await BaseCanvasService.prototype.init.call(this);
  this.composition=await import('../shared/composition.mjs');
  this.installProjectCore();
  return this.read();
 }
}

const uid=p=>p+'-'+crypto.randomUUID();
const sha256=b=>crypto.createHash('sha256').update(b).digest('hex');

const CRC_TABLE=(()=>{
 const t=new Uint32Array(256);
 for(let n=0;n<256;n++){
  let c=n;
  for(let k=0;k<8;k++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);
  t[n]=c>>>0;
 }
 return t;
})();
function crc32(buf){
 let c=0xffffffff;
 for(let i=0;i<buf.length;i++)c=CRC_TABLE[(c^buf[i])&0xff]^(c>>>8);
 return (c^0xffffffff)>>>0;
}
function pngChunk(type,data){
 const len=Buffer.alloc(4);
 len.writeUInt32BE(data.length,0);
 const tag=Buffer.from(type,'ascii');
 const crcBuf=Buffer.alloc(4);
 crcBuf.writeUInt32BE(crc32(Buffer.concat([tag,data])),0);
 return Buffer.concat([len,tag,data,crcBuf]);
}
function makeSolidPng(width,height,r,g,b){
 const sig=Buffer.from([137,80,78,71,13,10,26,10]);
 const ihdr=Buffer.alloc(13);
 ihdr.writeUInt32BE(width,0);
 ihdr.writeUInt32BE(height,4);
 ihdr[8]=8;ihdr[9]=2;ihdr[10]=0;ihdr[11]=0;ihdr[12]=0;
 const stride=1+width*3;
 const raw=Buffer.alloc(stride*height);
 for(let y=0;y<height;y++){
  const row=y*stride;
  raw[row]=0;
  for(let x=0;x<width;x++){
   raw[row+1+x*3]=r;
   raw[row+2+x*3]=g;
   raw[row+3+x*3]=b;
  }
 }
 return Buffer.concat([sig,pngChunk('IHDR',ihdr),pngChunk('IDAT',zlib.deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]);
}

async function createFixture(){
 const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'aicg-v122-tempid-'));
 const pngA=makeSolidPng(32,32,220,40,40);
 const pngB=makeSolidPng(32,32,40,120,220);
 const pngC=makeSolidPng(32,32,40,200,90);

 const libRoot=path.join(root,'library');
 const h=new UnifiedService(libRoot,{ProjectService:TestProjectService});
 await h.init();
 const projectId=uid('project');
 await h.workspaceCommand({
  commandId:uid('ws'),
  expectedRevision:0,
  operation:{type:'project-create',id:projectId,name:'V1.2.2 tempId test',description:'Local MCP wiring test'}
 });
 await h.selectProject(projectId);
 const s=h.active();

 function importAsset(bytes,fileName,label,x){
  const digest=sha256(bytes);
  const metadata={type:'image',mime:'image/png',ext:'.png',width:32,height:32,size:bytes.length,sha256:digest,name:fileName};
  fs.writeFileSync(s.repo.contentPath(metadata),bytes);
  const res=s.core.mutate(s.graph,{
   type:'asset.import',
   metadata,
   classification:'generic',
   label,
   source:{kind:'local-user-image',name:fileName,sha256:digest},
   position:{x,y:0}
  },{uid,hash:sha256});
  s.graph=res.graph;
  s.verifyGraph(s.graph);
  const fresh=s.graph.nodes.find(n=>n.id===res.created[0]);
  const media=s.graph.mediaVersions[fresh.payload.mediaVersionId];
  return {id:fresh.id,mediaVersionId:fresh.payload.mediaVersionId,sha256:media.sha256};
 }

 const assetA=importAsset(pngA,'frame-a.png','关键帧A',0);
 const assetB=importAsset(pngB,'frame-b.png','关键帧B',360);
 const assetC=importAsset(pngC,'frame-c-unread.png','未读关键帧C',720);
 h.refresh();

 const ctx=new CanvasContext(h);
 const b=new R3Broker(s,ctx,{engineering:true});
 const session=uid('session');
 b.connect(session,Date.now()+3600000);
 b.grant({proposalPermission:true});

 const call=(name,args)=>b.query(session,name,{
  scope:b.scope.handle,
  projectId:s.graph.projectId,
  graphId:s.graph.graphId,
  ...args
 });
 const readCanvas=async(limit=10)=>{
  const snap=await call('canvas_context_read',{target:{canvas:true},limit});
  let next=snap.coverage.nextOffset;
  while(next!==null){
   const page=await call('canvas_context_expand',{snapshotId:snap.snapshotId,offset:next,limit});
   next=page.coverage.nextOffset;
  }
  return snap;
 };
 const cleanup=async()=>{
  await h.close().catch(()=>{});
  fs.rmSync(root,{recursive:true,force:true});
 };
 return {root,libRoot,h,s,ctx,b,session,assetA,assetB,assetC,call,readCanvas,cleanup};
}

test('3.1 single-call 8-shot storyboard (33 atomic changes) wires frames, sets task_video_order, stays idempotent, undoes/redoes atomically, and survives C7 save/reopen',async()=>{
 const f=await createFixture();
 let reopened=null;
 try{
  const snap=await f.readCanvas();
  const baseRevision=f.s.graph.revision;
  const changes=[];
  const shotTemps=[];
  for(let i=1;i<=8;i++){
   const tid='shot-'+i;
   shotTemps.push(tid);
   changes.push({type:'create_node',tempId:tid,kind:'generate.video',label:`分镜0${i}`,text:`镜头${i}平稳推进`});
   changes.push({type:'video_mode',nodeId:tid,mode:'first-last',ratio:'adaptive'});
   changes.push({type:'relation_change',operation:{type:'frame.set',nodeId:tid,role:'firstFrame',sourceNodeId:f.assetA.id,mediaVersionId:f.assetA.mediaVersionId}});
   changes.push({type:'relation_change',operation:{type:'frame.set',nodeId:tid,role:'lastFrame',sourceNodeId:f.assetB.id,mediaVersionId:f.assetB.mediaVersionId}});
  }
  changes.push({type:'task_video_order',taskNodeIds:shotTemps});
  assert.equal(changes.length,33);

  const reqId=uid('storyboard');
  const receipt=await f.call('canvas_context_execute',{
   snapshotId:snap.snapshotId,
   requestId:reqId,
   summary:'单次原子创建8个首尾帧分镜并排定拼接顺序',
   changes
  });
  assert.equal(receipt.status,'applied');
  assert.equal(f.s.graph.revision,baseRevision+1,'entire 33-op storyboard must commit in 1 graph revision');
  assert.ok(receipt.tempIdMap,'receipt must return tempIdMap');
  assert.deepEqual(Object.keys(receipt.tempIdMap).sort(),[...shotTemps].sort());

  const resolvedIds=shotTemps.map(t=>receipt.tempIdMap[t]);
  assert.equal(new Set(resolvedIds).size,8);
  for(let i=0;i<8;i++){
   const nid=resolvedIds[i];
   assert.match(nid,/^node-[a-f0-9]{32}$/);
   const n=f.s.graph.nodes.find(x=>x.id===nid);
   assert.ok(n,'created video node must exist');
   assert.equal(n.kind,'generate.video');
   assert.equal(n.payload.parameters.mode,'first-last');
   const inEdges=f.s.graph.edges.filter(e=>e.target.nodeId===nid);
   assert.equal(inEdges.length,2);
   const firstEdge=inEdges.find(e=>e.role==='firstFrame');
   const lastEdge=inEdges.find(e=>e.role==='lastFrame');
   assert.equal(firstEdge?.source.nodeId,f.assetA.id);
   assert.equal(firstEdge?.binding.mediaRef?.mediaVersionId,f.assetA.mediaVersionId);
   assert.equal(lastEdge?.source.nodeId,f.assetB.id);
   assert.equal(lastEdge?.binding.mediaRef?.mediaVersionId,f.assetB.mediaVersionId);
  }
  // Verify initialLayout placed all 8 new nodes without overlapping each other or existing assets
  const boxes=f.s.graph.nodes.map(n=>({id:n.id,x:n.position.x,y:n.position.y,...bounds(n)}));
  for(let i=0;i<boxes.length;i++){
   for(let j=i+1;j<boxes.length;j++){
    assert.equal(overlap(boxes[i],boxes[j]),false,`nodes ${boxes[i].id} and ${boxes[j].id} must not overlap`);
   }
  }
  // Verify task_video_order
  assert.deepEqual(f.s.graph.sequence.mergeTasks.taskNodeIds,resolvedIds);

  // Verify idempotent replay returns identical tempIdMap without creating duplicate nodes
  const replay=await f.call('canvas_context_execute',{
   snapshotId:snap.snapshotId,
   requestId:reqId,
   summary:'单次原子创建8个首尾帧分镜并排定拼接顺序',
   changes
  });
  assert.deepEqual(replay.tempIdMap,receipt.tempIdMap);
  assert.equal(replay.commandId,receipt.commandId);
  assert.equal(f.s.graph.revision,baseRevision+1);
  assert.equal(f.s.graph.nodes.length,3+8);

  // Verify canvas_request_receipt also preserves tempIdMap
  const queried=await f.call('canvas_request_receipt',{requestId:reqId});
  assert.deepEqual(queried.tempIdMap,receipt.tempIdMap);

  // Single-step atomic undo reverts all 8 nodes, 16 edges, and mergeTasks
  const snapAfter=await f.readCanvas();
  const undoReceipt=await f.call('canvas_context_undo',{
   snapshotId:snapAfter.snapshotId,
   requestId:uid('undo-storyboard'),
   summary:'单步撤销8分镜原子批处理',
   targetCommandId:receipt.commandId
  });
  assert.equal(undoReceipt.status,'applied');
  assert.equal(f.s.graph.nodes.length,3);
  assert.equal(f.s.graph.edges.length,0);
  assert.equal(f.s.graph.sequence.mergeTasks,undefined);

  // Redo via undo of undo restores exact persisted IDs, edges, and mergeTasks
  const snapUndone=await f.readCanvas();
  const redoReceipt=await f.call('canvas_context_undo',{
   snapshotId:snapUndone.snapshotId,
   requestId:uid('redo-storyboard'),
   summary:'重做8分镜原子批处理',
   targetCommandId:undoReceipt.commandId
  });
  assert.equal(redoReceipt.status,'applied');
  assert.equal(f.s.graph.nodes.length,11);
  assert.equal(f.s.graph.edges.length,16);
  assert.deepEqual(f.s.graph.sequence.mergeTasks.taskNodeIds,resolvedIds);

  // Save to C7 SQLite, close, and reopen to prove zero C7 schema / persistence regressions
  await f.s.save({operationId:uid('save'),expectedRevision:f.s.graph.revision});
  const savedRevision=f.s.graph.revision;
  await f.h.close();
  reopened=new UnifiedService(f.libRoot,{ProjectService:TestProjectService});
  await reopened.init();
  const g2=reopened.active().graph;
  assert.equal(g2.revision,savedRevision);
  assert.equal(g2.nodes.length,11);
  assert.equal(g2.edges.length,16);
  assert.deepEqual(g2.sequence.mergeTasks.taskNodeIds,resolvedIds);
  for(const nid of resolvedIds){
   assert.ok(g2.nodes.some(n=>n.id===nid));
  }
 }finally{
  await reopened?.close().catch(()=>{});
  await f.cleanup();
 }
});

test('3.1 same-call prompt node creation + text update + relation.set versionId auto-binding + task_model + promptMode',async()=>{
 const f=await createFixture();
 try{
  const snap=await f.readCanvas();
  const receipt=await f.call('canvas_context_execute',{
   snapshotId:snap.snapshotId,
   requestId:uid('prompt-wire'),
   summary:'同次创建共享提示词并连入图片任务',
   changes:[
    {type:'create_node',tempId:'shared-style',kind:'prompt',label:'共享风格',text:'draft style'},
    {type:'text',nodeId:'shared-style',text:'cinematic neon rain, anamorphic lens'},
    {type:'create_node',tempId:'hero-img',kind:'generate.image',label:'主角定妆图',text:'standing on rooftop'},
    {type:'prompt',nodeId:'hero-img',text:'standing on rooftop at dusk',promptMode:'external-then-inline'},
    {type:'task_model',nodeId:'hero-img',model:{version:1,routingId:'route-1',connectionId:'conn-1',modelId:'model-img',inputKind:'provider'}},
    {type:'relation_change',operation:{
     type:'relation.set',
     edgeId:null,
     targetNodeId:'hero-img',
     targetPortKey:'prompt',
     sourceNodeId:'shared-style',
     versionId:'shared-style',
     role:'prompt',
     inputOrder:0
    }},
    {type:'relation_change',operation:{
     type:'relation.set',
     edgeId:null,
     targetNodeId:'hero-img',
     targetPortKey:'reference',
     sourceNodeId:f.assetA.id,
     versionId:f.assetA.mediaVersionId,
     role:'character',
     inputOrder:0
    }}
   ]
  });
  assert.equal(receipt.status,'applied');
  const promptId=receipt.tempIdMap['shared-style'];
  const imgId=receipt.tempIdMap['hero-img'];
  assert.ok(promptId&&imgId);

  const promptNode=f.s.graph.nodes.find(n=>n.id===promptId);
  const imgNode=f.s.graph.nodes.find(n=>n.id===imgId);
  const promptEdge=f.s.graph.edges.find(e=>e.target.nodeId===imgId&&e.role==='prompt');
  assert.ok(promptEdge,'prompt edge must be created');
  assert.equal(promptEdge.source.nodeId,promptId);
  assert.equal(promptEdge.binding.textVersionId,promptNode.payload.currentTextVersionId,'versionId must resolve to the updated textVersionId');
  assert.equal(imgNode.payload.taskModel.modelId,'model-img');

  const eff=f.s.core.effectiveInput(f.s.graph,imgNode);
  assert.ok(eff.prompt.includes('cinematic neon rain, anamorphic lens'),'external updated prompt must be active');
  assert.ok(eff.prompt.includes('standing on rooftop at dusk'),'inline prompt must be active');
  assert.equal(eff.media.length,1);
  assert.equal(eff.media[0].sourceNodeId,f.assetA.id);
 }finally{
  await f.cleanup();
 }
});

test('3.1 validation guards: duplicate tempId, conflict with existing ID, forward ref, unread existing asset, late atomic rollback, and 48/49 batch cap',async()=>{
 const f=await createFixture();
 try{
  // Read ONLY the first 2 nodes (assetA, assetB) so assetC stays UNREAD
  const partialSnap=await f.call('canvas_context_read',{target:{canvas:true},limit:2});
  assert.equal(partialSnap.nodes.length,2);
  const readIds=new Set(partialSnap.nodes.map(n=>n.id));
  const unreadAsset=[f.assetA,f.assetB,f.assetC].find(a=>!readIds.has(a.id));
  const readAsset=[f.assetA,f.assetB,f.assetC].find(a=>readIds.has(a.id));
  assert.ok(unreadAsset&&readAsset);
  const rev0=f.s.graph.revision;

  // 1. Duplicate tempId -> TEMP_ID_DUPLICATE
  await assert.rejects(()=>f.call('canvas_context_execute',{
   snapshotId:partialSnap.snapshotId,
   requestId:uid('dup-temp'),
   summary:'dup tempId',
   changes:[
    {type:'create_node',tempId:'dup-1',kind:'generate.video',label:'A1'},
    {type:'create_node',tempId:'dup-1',kind:'generate.video',label:'A2'}
   ]
  }),{code:'TEMP_ID_DUPLICATE'});
  assert.equal(f.s.graph.revision,rev0);

  // 2. tempId colliding with existing node ID -> TEMP_ID_CONFLICT
  await assert.rejects(()=>f.call('canvas_context_execute',{
   snapshotId:partialSnap.snapshotId,
   requestId:uid('conflict-temp'),
   summary:'conflict existing ID',
   changes:[
    {type:'create_node',tempId:readAsset.id,kind:'generate.video',label:'Conflict'}
   ]
  }),{code:'TEMP_ID_CONFLICT'});
  assert.equal(f.s.graph.revision,rev0);

  // 3. Forward reference to tempId declared later -> SNAPSHOT_TARGET_NOT_READ
  await assert.rejects(()=>f.call('canvas_context_execute',{
   snapshotId:partialSnap.snapshotId,
   requestId:uid('forward-ref'),
   summary:'forward reference rejected',
   changes:[
    {type:'video_mode',nodeId:'later-shot',mode:'first-last'},
    {type:'create_node',tempId:'later-shot',kind:'generate.video',label:'Later'}
   ]
  }),{code:'SNAPSHOT_TARGET_NOT_READ'});
  assert.equal(f.s.graph.revision,rev0);

  // 4. Unread existing asset wired to a valid tempId -> SNAPSHOT_TARGET_NOT_READ
  await assert.rejects(()=>f.call('canvas_context_execute',{
   snapshotId:partialSnap.snapshotId,
   requestId:uid('unread-src'),
   summary:'unread asset rejected',
   changes:[
    {type:'create_node',tempId:'valid-shot',kind:'generate.video',label:'ValidShot'},
    {type:'relation_change',operation:{type:'frame.set',nodeId:'valid-shot',role:'firstFrame',sourceNodeId:unreadAsset.id,mediaVersionId:unreadAsset.mediaVersionId}}
   ]
  }),{code:'SNAPSHOT_TARGET_NOT_READ'});
  assert.equal(f.s.graph.revision,rev0);
  assert.equal(f.s.graph.nodes.length,3);

  // 5. Late failure in batch rolls back entire transaction atomically
  const fullSnap=await f.readCanvas();
  await assert.rejects(()=>f.call('canvas_context_execute',{
   snapshotId:fullSnap.snapshotId,
   requestId:uid('late-rollback'),
   summary:'late duplicate label fails whole batch',
   changes:[
    {type:'create_node',tempId:'good-shot',kind:'generate.video',label:'唯一名称'},
    {type:'relation_change',operation:{type:'frame.set',nodeId:'good-shot',role:'firstFrame',sourceNodeId:f.assetA.id,mediaVersionId:f.assetA.mediaVersionId}},
    {type:'create_node',tempId:'bad-shot',kind:'generate.video',label:'唯一名称'}
   ]
  }),{code:'CANVAS_NAME_EXISTS'});
  assert.equal(f.s.graph.revision,rev0);
  assert.equal(f.s.graph.nodes.length,3);
  assert.equal(f.s.graph.edges.length,0);

  // 6. 49 changes exceeds snapshotChanges maxItems:48 -> MCP_SCHEMA
  const tooMany=Array.from({length:49},(_,i)=>({type:'create_node',tempId:'over-'+i,kind:'text',label:'T'+i,text:'x'}));
  await assert.rejects(()=>f.call('canvas_context_execute',{
   snapshotId:fullSnap.snapshotId,
   requestId:uid('over-48'),
   summary:'49 changes rejected',
   changes:tooMany
  }),/MCP_SCHEMA/);
  assert.equal(f.s.graph.revision,rev0);

  // 7. Exactly 48 changes succeeds atomically (16 video nodes + 16 video_mode + 15 frame.set + 1 task_video_order = 48!)
  const exact48=[];
  const orderIds=[];
  for(let i=0;i<16;i++){
   const tid='cap-'+i;
   orderIds.push(tid);
   exact48.push({type:'create_node',tempId:tid,kind:'generate.video',label:'上限分镜'+i,text:'ok'});
   exact48.push({type:'video_mode',nodeId:tid,mode:'first'});
   if(i<15)exact48.push({type:'relation_change',operation:{type:'frame.set',nodeId:tid,role:'firstFrame',sourceNodeId:f.assetA.id,mediaVersionId:f.assetA.mediaVersionId}});
  }
  exact48.push({type:'task_video_order',taskNodeIds:orderIds});
  assert.equal(exact48.length,48);
  const capReceipt=await f.call('canvas_context_execute',{
   snapshotId:fullSnap.snapshotId,
   requestId:uid('exact-48'),
   summary:'48项原子批处理',
   changes:exact48
  });
  assert.equal(capReceipt.status,'applied');
  assert.equal(Object.keys(capReceipt.tempIdMap).length,16);
  assert.equal(f.s.graph.nodes.length,3+16);
  assert.equal(f.s.graph.edges.length,15);

  // 8. Execute without tempId does not include tempIdMap on receipt
  const snap2=await f.readCanvas();
  const plain=await f.call('canvas_context_execute',{
   snapshotId:snap2.snapshotId,
   requestId:uid('plain-create'),
   summary:'无tempId建框',
   changes:[{type:'create_node',kind:'text',label:'普通笔记',text:'hello'}]
  });
  assert.equal(plain.status,'applied');
  assert.equal('tempIdMap' in plain,false);
 }finally{
  await f.cleanup();
 }
});

test('3.1 canvas_context_propose supports tempId wiring, returns tempIdMap, and materializes exact IDs on apply()',async()=>{
 const f=await createFixture();
 try{
  const snap=await f.readCanvas();
  const rev0=f.s.graph.revision;
  const propReq=uid('propose-temp');
  const proposal=await f.call('canvas_context_propose',{
   snapshotId:snap.snapshotId,
   requestId:propReq,
   summary:'提案：创建分镜并接首尾帧',
   changes:[
    {type:'create_node',tempId:'prop-shot',kind:'generate.video',label:'提案分镜01',text:'slow pan'},
    {type:'video_mode',nodeId:'prop-shot',mode:'first-last'},
    {type:'relation_change',operation:{type:'frame.set',nodeId:'prop-shot',role:'firstFrame',sourceNodeId:f.assetA.id,mediaVersionId:f.assetA.mediaVersionId}},
    {type:'relation_change',operation:{type:'frame.set',nodeId:'prop-shot',role:'lastFrame',sourceNodeId:f.assetB.id,mediaVersionId:f.assetB.mediaVersionId}}
   ]
  });
  assert.equal(proposal.status,'pending');
  assert.equal(f.s.graph.revision,rev0,'propose must not mutate graph');
  assert.equal(f.s.graph.nodes.length,3);
  assert.ok(proposal.tempIdMap?.['prop-shot'],'proposal must return tempIdMap');
  const expectedNodeId=proposal.tempIdMap['prop-shot'];
  assert.match(expectedNodeId,/^node-[a-f0-9]{32}$/);

  // Idempotent propose replay returns same proposal and tempIdMap
  const replay=await f.call('canvas_context_propose',{
   snapshotId:snap.snapshotId,
   requestId:propReq,
   summary:'提案：创建分镜并接首尾帧',
   changes:[
    {type:'create_node',tempId:'prop-shot',kind:'generate.video',label:'提案分镜01',text:'slow pan'},
    {type:'video_mode',nodeId:'prop-shot',mode:'first-last'},
    {type:'relation_change',operation:{type:'frame.set',nodeId:'prop-shot',role:'firstFrame',sourceNodeId:f.assetA.id,mediaVersionId:f.assetA.mediaVersionId}},
    {type:'relation_change',operation:{type:'frame.set',nodeId:'prop-shot',role:'lastFrame',sourceNodeId:f.assetB.id,mediaVersionId:f.assetB.mediaVersionId}}
   ]
  });
  assert.equal(replay.proposalId,proposal.proposalId);
  assert.deepEqual(replay.tempIdMap,proposal.tempIdMap);

  // Apply proposal (simulating native user confirm)
  const applied=await f.b.apply(proposal.proposalId);
  assert.equal(applied.receipt.committedRevision,rev0+1);
  const created=f.s.graph.nodes.find(n=>n.id===expectedNodeId);
  assert.ok(created,'applied node must use exact tempIdMap ID');
  assert.equal(created.payload.parameters.mode,'first-last');
  assert.equal(f.s.graph.edges.filter(e=>e.target.nodeId===expectedNodeId).length,2);
 }finally{
  await f.cleanup();
 }
});
