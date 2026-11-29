'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const ROOT=path.resolve(__dirname,'..');

function makeMedia(id,sha,ext='.webp',mime='image/webp'){
 return {id,assetId:'asset-'+id,type:'image',sha256:sha,ext,mime,size:1024,width:1024,height:576};
}

function makeGraphWithEdges(taskKind,edges){
 const sha1='a'.repeat(64),sha2='b'.repeat(64),sha3='c'.repeat(64);
 return {
  projectId:'proj-1',graphId:'graph-1',revision:3,
  mediaVersions:{
   'mv-1':makeMedia('mv-1',sha1,'.webp','image/webp'),
   'mv-2':makeMedia('mv-2',sha2,'.png','image/png'),
   'mv-3':makeMedia('mv-3',sha3,'.jpg','image/jpeg')
  },
  nodes:[
   {id:'img-1',kind:'asset.image',humanCode:'素材01',label:'scene.webp',payload:{assetId:'asset-mv-1',mediaVersionId:'mv-1'}},
   {id:'img-2',kind:'asset.image',humanCode:'素材02',label:'end.png',payload:{assetId:'asset-mv-2',mediaVersionId:'mv-2'}},
   {id:'img-3',kind:'asset.image',humanCode:'素材03',label:'ref.jpg',payload:{assetId:'asset-mv-3',mediaVersionId:'mv-3'}},
   {id:'task-1',kind:taskKind,humanCode:'分镜01',label:'视频生成',payload:{}}
  ],
  edges
 };
}

test('P0-1: providerSelectionFromGraph derives FIRST_FRAME, FIRST_LAST_FRAME, MULTI_REFERENCE, and IMAGE_REFERENCE from wired edges',async()=>{
 const {providerSelectionFromGraph}=await import('../shared/task-settings.mjs');
 const caps={TEXT_TO_VIDEO:{},FIRST_FRAME:{},FIRST_LAST_FRAME:{},MULTI_REFERENCE:{}};

 // First frame only
 const g1=makeGraphWithEdges('generate.video',[
  {id:'e1',source:{nodeId:'img-1'},target:{nodeId:'task-1'},role:'firstFrame',inputOrder:0,binding:{mediaRef:{mediaVersionId:'mv-1'}}}
 ]);
 const r1=providerSelectionFromGraph(g1,'task-1',caps);
 assert.equal(r1.recommendedMode,'FIRST_FRAME');
 assert.equal(r1.hasWiredImages,true);
 assert.deepEqual(r1.wiredAssetIds,['img-1']);
 assert.equal(r1.selectionsByMode.FIRST_FRAME.length,1);
 assert.equal(r1.selectionsByMode.FIRST_FRAME[0].role,'FIRST_FRAME');

 // First + Last frame
 const g2=makeGraphWithEdges('generate.video',[
  {id:'e1',source:{nodeId:'img-1'},target:{nodeId:'task-1'},role:'firstFrame',inputOrder:0,binding:{mediaRef:{mediaVersionId:'mv-1'}}},
  {id:'e2',source:{nodeId:'img-2'},target:{nodeId:'task-1'},role:'lastFrame',inputOrder:1,binding:{mediaRef:{mediaVersionId:'mv-2'}}}
 ]);
 const r2=providerSelectionFromGraph(g2,'task-1',caps);
 assert.equal(r2.recommendedMode,'FIRST_LAST_FRAME');
 assert.equal(r2.selectionsByMode.FIRST_LAST_FRAME.length,2);
 assert.deepEqual(r2.selectionsByMode.FIRST_LAST_FRAME.map(x=>x.role),['FIRST_FRAME','LAST_FRAME']);
 assert.notEqual(r1.signature,r2.signature);

 // Reference ports -> MULTI_REFERENCE when supported
 const g3=makeGraphWithEdges('generate.video',[
  {id:'e3',source:{nodeId:'img-1'},target:{nodeId:'task-1'},role:'product',inputOrder:0,binding:{mediaRef:{mediaVersionId:'mv-1'}}},
  {id:'e4',source:{nodeId:'img-3'},target:{nodeId:'task-1'},role:'character',inputOrder:1,binding:{mediaRef:{mediaVersionId:'mv-3'}}}
 ]);
 const r3=providerSelectionFromGraph(g3,'task-1',caps);
 assert.equal(r3.recommendedMode,'MULTI_REFERENCE');
 assert.equal(r3.selectionsByMode.MULTI_REFERENCE.length,2);

 // Image task with wired reference -> IMAGE_REFERENCE
 const g4=makeGraphWithEdges('generate.image',[
  {id:'e5',source:{nodeId:'img-2'},target:{nodeId:'task-1'},role:'style',inputOrder:0,binding:{mediaRef:{mediaVersionId:'mv-2'}}}
 ]);
 const r4=providerSelectionFromGraph(g4,'task-1',{TEXT_TO_IMAGE:{},IMAGE_REFERENCE:{}});
 assert.equal(r4.recommendedMode,'IMAGE_REFERENCE');
 assert.equal(r4.selectionsByMode.IMAGE_REFERENCE.length,1);
 assert.equal(r4.selectionsByMode.IMAGE_REFERENCE[0].role,'REFERENCE');
});

test('P0-2: MCP stdio & native bridge raise generation.submit/recover timeout to >= 600s and reject pre-dispatch cancellation cleanly',async()=>{
 const stdioSrc=fs.readFileSync(path.join(ROOT,'desktop/mcp/stdio.cjs'),'utf8');
 const bridgeSrc=fs.readFileSync(path.join(ROOT,'tools/connect-native-codex.cjs'),'utf8');
 assert.match(stdioSrc,/generation\.submit.*generation\.recover.*660000|660000/);
 assert.match(bridgeSrc,/generation\.submit.*generation\.recover.*660000|660000/);

 const {WorkbenchOperations}=require('../desktop/workbench-operations.cjs');
 const rows=new Map(),rejected=[];
 const makeBroker=invoke=>({
  scope:{workbenchPermission:true,workspacePermission:true},
  assert:()=>{},
  commandId:id=>'cmd-'+id,
  onApplied:()=>{},
  context:{row:()=>({projection:{graphRevision:1}}),assertFresh:()=>{},draftStatus:()=>false},
  journal:{rows,bind:b=>rows.set(b.requestId,{...b}),reject:(b,e)=>{rejected.push({b,e});rows.set(b.requestId,{...b,type:'rejected',error:{code:e.code,message:e.message}});}},
  s:{requireWritable:()=>{},graph:{projectId:'p1',graphId:'g1'},host:{root:os.tmpdir(),repo:{root:os.tmpdir(),identity:{libraryId:'lib-1'}},options:{applicationOperations:{has:()=>true,invoke}}}}
 });
 const opsCancel=new WorkbenchOperations(makeBroker(async()=>{throw Object.assign(Error('cancelled'),{code:'GEMINI_CONFIRMATION_CANCELLED'});}));
 await assert.rejects(opsCancel.call({},{action:'generation.submit',requestId:'req-cancel-1',snapshotId:'s1',input:{nodeId:'n1',previewId:'p1'}}),{code:'GEMINI_CONFIRMATION_CANCELLED'});
 assert.equal(rejected.length,1);
 assert.equal(opsCancel.receipt(rows.get('req-cancel-1')).status,'rejected');

 const opsUnknown=new WorkbenchOperations(makeBroker(async()=>{throw Object.assign(Error('network'),{code:'GEMINI_NETWORK'});}));
 await assert.rejects(opsUnknown.call({},{action:'generation.submit',requestId:'req-unknown-1',snapshotId:'s1',input:{nodeId:'n1',previewId:'p1'}}),{code:'GEMINI_NETWORK'});
 assert.equal(opsUnknown.receipt(rows.get('req-unknown-1')).status,'outcome-unknown');
});

test('P0-3: all overseas HTTPS providers wire local-proxy-transport.cjs',()=>{
 const providers=[
  'desktop/gemini-provider.cjs',
  'desktop/openai-provider.cjs',
  'desktop/runway-provider.cjs',
  'desktop/xai-provider.cjs',
  'desktop/kling-provider.cjs',
  'desktop/minimax-provider.cjs',
  'desktop/wan-provider.cjs',
  'desktop/bfl-provider.cjs',
  'desktop/byteplus-provider.cjs'
 ];
 for(const rel of providers){
  const src=fs.readFileSync(path.join(ROOT,rel),'utf8');
  assert.match(src,/local-proxy-transport\.cjs/,rel+' must import local-proxy-transport.cjs');
  assert.match(src,/proxyOptionsFor/,rel+' must call proxyOptionsFor');
 }
});

test('P1-1 / P1-2 / P1-3: LibTV floating composer dock, custom duration stepper, anti-mischarge warning, friendly roles, and draft locator banner',async()=>{
 const nodesSrc=fs.readFileSync(path.join(ROOT,'src/Nodes.tsx'),'utf8');
 const mainSrc=fs.readFileSync(path.join(ROOT,'src/main.tsx'),'utf8');
 const panelSrc=fs.readFileSync(path.join(ROOT,'src/ProviderTaskPanel.tsx'),'utf8');
 const dockSrc=fs.readFileSync(path.join(ROOT,'src/TaskComposerDock.tsx'),'utf8');
 const {messages}=await import('../shared/ui-messages.mjs');

 // TaskSettings is no longer expanding inside ReactFlow task cards
 assert.doesNotMatch(nodesSrc,/<TaskSettings\b/);
 assert.match(nodesSrc,/task-card-summary/);

 // Floating dock lives in main.tsx outside ReactFlow and stops drag/wheel propagation
 assert.match(mainSrc,/<TaskComposerDock\b/);
 assert.match(dockSrc,/onMouseDown=\{e=>e\.stopPropagation\(\)\}/);
 assert.match(dockSrc,/onWheel=\{e=>e\.stopPropagation\(\)\}/);

 // Custom stepper & quick duration presets replace fragile native spin arrows
 assert.match(panelSrc,/param-stepper/);
 assert.match(panelSrc,/stepper-btn/);
 assert.match(panelSrc,/preset-chip/);
 assert.match(panelSrc,/wired-mismatch-warning/);
 assert.match(panelSrc,/providerSelectionFromGraph/);

 // Uncommitted task draft locator banner + accurate Manual Save warning
 assert.match(mainSrc,/task-draft-banner/);
 assert.match(mainSrc,/定位到任务/);
 assert.match(mainSrc,/放弃未应用设置/);

 // Friendly translations for roles and INPUT_MIME
 assert.equal(messages.FIRST_FRAME['zh-CN'],'首帧');
 assert.equal(messages.LAST_FRAME['zh-CN'],'尾帧');
 assert.equal(messages.REFERENCE['zh-CN'],'参考图');
 assert.match(messages.INPUT_MIME['zh-CN'],/PNG|JPEG/);
});

test('P1-4 / P2-1 / P2-3: unified canvas://*-result/ fallback, onUpdate wiring, real asset ext, unified providerJobs, and valid MCP pins',()=>{
 const c6=fs.readFileSync(path.join(ROOT,'desktop/c6-main.cjs'),'utf8');
 const svc=fs.readFileSync(path.join(ROOT,'desktop/api-ui-service.cjs'),'utf8');

 // Unified PROVIDER_RESULT_SPECS covering all 8 providers with Journal fallback
 assert.match(c6,/PROVIDER_RESULT_SPECS/);
 for(const host of ['kling-result','bfl-result','minimax-result','xai-result','wan-result','gemini-result','openai-result','runway-result']){
  assert.ok(c6.includes(`'${host}'`),'missing unified result host: '+host);
 }

 // Unified providerJobs (no stray geminiJobs / openaiJobs counters)
 assert.match(c6,/providerJobs=\{gemini:0,openai:0,wan:0,runway:0,minimax:0,bfl:0,kling:0,xai:0\}/);
 assert.doesNotMatch(c6,/\bgeminiJobs\b|\bopenaiJobs\b/);

 // Real file extension preservation in uiContext
 assert.match(c6,/const mediaFilename=/);
 assert.doesNotMatch(c6,/source\?\.label\?\?m\.sourceNodeId\)\+'\.png'/);

 // onUpdate wired for geminiFor, wanFor, runwayFor
 assert.match(svc,/wanFactory\(\{context,connectionId,key,onUpdate:/);
 assert.match(svc,/geminiFactory\(\{context,connectionId,key,onUpdate:/);
 assert.match(svc,/runwayFactory\(\{context,connectionId,key,onUpdate:/);

 // MCP bridge pins match actual file SHA-256
 const sha=rel=>crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,rel))).digest('hex');
 const nativePins=JSON.parse(fs.readFileSync(path.join(ROOT,'desktop/mcp/native-bridge-pins.json'),'utf8'));
 const termPins=JSON.parse(fs.readFileSync(path.join(ROOT,'desktop/mcp/terminal-pins.json'),'utf8'));
 assert.equal(nativePins.files['desktop/c6-main.cjs'],sha('desktop/c6-main.cjs'));
 assert.equal(nativePins.files['tools/connect-native-codex.cjs'],sha('tools/connect-native-codex.cjs'));
 assert.equal(termPins.nativeScriptSha256,sha('tools/connect-native-codex.cjs'));
});
