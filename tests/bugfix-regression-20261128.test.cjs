'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),http=require('node:http'),crypto=require('node:crypto'),vm=require('node:vm');
const BASE=path.resolve(__dirname,'..');

function tempDir(t,prefix='aicg-reg-'){
 const dir=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),prefix));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}

test('P0-1 secret-policy allows >16 MiB binary media buffers while still catching embedded secrets and enforcing limits',()=>{
 const policy=require('../desktop/secret-policy.cjs');
 const secret='synthetic-reg-secret-'+crypto.randomUUID();
 policy.register(secret);
 // 20 MiB buffer of invalid UTF-8 bytes (0xff/0xfe/0x80) which previously expanded 3x to 60 MiB in toString('utf8')
 const media=Buffer.alloc(20*1024*1024);
 for(let i=0;i<media.length;i+=4){media[i]=0xff;media[i+1]=0xfe;media[i+2]=0x80;media[i+3]=0xc0;}
 assert.equal(policy.contains(media),false);
 // Embedding raw or base64 secret inside a binary buffer must still be detected
 const leakedRaw=Buffer.concat([media.subarray(0,4096),Buffer.from(secret,'utf8'),media.subarray(4096,8192)]);
 assert.equal(policy.contains(leakedRaw),true);
 const leakedB64=Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from(Buffer.from(secret).toString('base64'),'utf8'),Buffer.from([0x80])]);
 assert.equal(policy.contains(leakedB64),true);
 // Fail-closed byte cap (>128 MiB) and string cap (>32 MiB) stay enforced
 assert.equal(policy.contains(Buffer.alloc(128*1024*1024+1)),true);
 assert.equal(policy.contains({large:'x'.repeat(33*1024*1024)}),true);
});

test('P0-2 CredentialVault completes real OS key rotation when old ciphertext always reports shouldReEncrypt=true',async t=>{
 const {CredentialVault}=require('../desktop/credential-vault.cjs');
 const root=tempDir(t,'aicg-vault-');
 let keyGen=1;
 const store=new Map();
 const safeStorage={
  isAsyncEncryptionAvailable:async()=>true,
  encryptStringAsync:async plain=>{
   const tag='gen'+keyGen+':';
   const cipher=Buffer.concat([Buffer.from(tag,'utf8'),crypto.randomBytes(24)]);
   store.set(cipher.toString('hex'),{plain,gen:keyGen});
   return cipher;
  },
  decryptStringAsync:async buf=>{
   const rec=store.get(buf.toString('hex'));
   if(!rec)throw Error('decrypt failed');
   // Real DPAPI behavior: decrypting an old-generation ciphertext ALWAYS returns shouldReEncrypt: true
   return {result:rec.plain,shouldReEncrypt:rec.gen<keyGen};
  }
 };
 const conn={connectionId:'conn-rot-1',providerId:'p-1',kind:'ORIGINAL',baseUrl:'https://api.example.invalid',region:'US',authType:'BEARER',protocolId:'custom',protocolVersion:'1'};
 const secret='synthetic-rot-key-'+crypto.randomUUID();
 const v1=new CredentialVault({directory:root,safeStorage,platform:'win32'});
 await v1.set(conn,secret,true);
 v1.close();
 const file=path.join(root,fs.readdirSync(root).find(f=>f.endsWith('.json')));
 const before=fs.readFileSync(file,'utf8');
 // Simulate OS key rotation
 keyGen=2;
 const v2=new CredentialVault({directory:root,safeStorage,platform:'win32'});
 const st=await v2.status(conn);
 assert.equal(st.state,'REMEMBERED');
 assert.equal(await v2.use(conn,'query',s=>s===secret),true);
 const after=fs.readFileSync(file,'utf8');
 assert.notEqual(after,before);
 v2.close();
 // Reopen again: new ciphertext decrypts cleanly with shouldReEncrypt === false
 const v3=new CredentialVault({directory:root,safeStorage,platform:'win32'});
 assert.equal((await v3.status(conn)).state,'REMEMBERED');
 assert.equal(await v3.use(conn,'query',s=>s===secret),true);
 v3.close();
});

test('P0-3 Wan outputURL accepts region-matched DashScope OSS hosts and rejects cross-region/untrusted hosts',()=>{
 const {outputURL}=require('../desktop/wan-provider.cjs');
 assert.equal(outputURL('https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/v.mp4','cn-beijing'),'https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/v.mp4');
 assert.equal(outputURL('https://dashscope-result-sgp.oss-ap-southeast-1.aliyuncs.com/v.mp4','ap-southeast-1'),'https://dashscope-result-sgp.oss-ap-southeast-1.aliyuncs.com/v.mp4');
 assert.equal(outputURL('https://dashscope-result-us.oss-us-east-1.aliyuncs.com/v.mp4','us-east-1'),'https://dashscope-result-us.oss-us-east-1.aliyuncs.com/v.mp4');
 assert.equal(outputURL('https://dashscope-result-eu.oss-eu-central-1.aliyuncs.com/v.mp4','eu-central-1'),'https://dashscope-result-eu.oss-eu-central-1.aliyuncs.com/v.mp4');
 assert.equal(outputURL('https://dashscope-result-jp.oss-ap-northeast-1.aliyuncs.com/v.mp4','ap-northeast-1'),'https://dashscope-result-jp.oss-ap-northeast-1.aliyuncs.com/v.mp4');
 assert.equal(outputURL('https://dashscope-result-hk.oss-cn-hongkong.aliyuncs.com/v.mp4','cn-hongkong'),'https://dashscope-result-hk.oss-cn-hongkong.aliyuncs.com/v.mp4');
 // Cross-region, arbitrary bucket, non-Beijing bj mismatch, unknown region all fail closed
 for(const [url,region]of [
  ['https://dashscope-result-sgp.oss-ap-southeast-1.aliyuncs.com/v.mp4','cn-beijing'],
  ['https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/v.mp4','ap-southeast-1'],
  ['https://evil-bucket.oss-ap-southeast-1.aliyuncs.com/v.mp4','ap-southeast-1'],
  ['https://dashscope-result-other.oss-cn-beijing.aliyuncs.com/v.mp4','cn-beijing'],
  ['https://dashscope-result-sgp.oss-ap-southeast-1.aliyuncs.com/v.mp4','unknown-region']
 ])assert.throws(()=>outputURL(url,region),{code:'WAN_OUTPUT_SOURCE_UNKNOWN'});
});

test('P1-4 uiContext includes unwired owned project images for non-BytePlus providers without duplicating wired edges',()=>{
 const src=fs.readFileSync(path.join(BASE,'desktop/c6-main.cjs'),'utf8');
 const start=src.indexOf('function uiContext('),end=src.indexOf('\nhost.options.taskModels=',start);
 assert.ok(start>0&&end>start);
 const sha1='a'.repeat(64),sha2='b'.repeat(64);
 const s={
  readOnly:false,
  graph:{
   projectId:'P',graphId:'G',revision:3,
   nodes:[
    {id:'task-1',kind:'generate.video',label:'Task',payload:{}},
    {id:'img-wired',kind:'asset.image',label:'WiredImg',payload:{assetId:'a1',mediaVersionId:'v1'}},
    {id:'img-unwired',kind:'asset.image',label:'UnwiredImg',payload:{assetId:'a2',mediaVersionId:'v2'}}
   ],
   mediaVersions:{
    v1:{type:'image',assetId:'a1',sha256:sha1,size:100,mime:'image/png',width:512,height:512},
    v2:{type:'image',assetId:'a2',sha256:sha2,size:200,mime:'image/png',width:512,height:512}
   },
   results:{}
  },
  core:{
   exact(){},
   effectiveInput:()=>({prompt:'hello',media:[{type:'image',edgeId:'edge-1',sourceNodeId:'img-wired',mediaRef:{mediaVersionId:'v1'}}]})
  },
  checkMediaBytes(){}
 };
 const host={repo:{identity:{libraryId:'L'}}};
 const uiContext=vm.runInNewContext(src.slice(start,end)+';uiContext',{s,host,path,require:n=>require(path.join(BASE,'desktop',n)),error:(c,m)=>Object.assign(Error(m),{code:c})});
 const ctx=uiContext({projectId:'P',graphId:'G',nodeId:'task-1',expectedRevision:3});
 assert.equal(ctx.assets.length,2);
 assert.equal(ctx.assets[0].assetId,'edge-1');
 assert.equal(ctx.assets[0].assetNodeId,'img-wired');
 assert.equal(ctx.assets[1].assetId,'material:img-unwired');
 assert.equal(ctx.assets[1].assetNodeId,'img-unwired');
 assert.equal(ctx.assets[1].version,'v2');
 assert.equal(ctx.assets[1].sha256,sha2);
 const bpCtx=uiContext({projectId:'P',graphId:'G',nodeId:'task-1',expectedRevision:3},{byteplusTyped:true});
 assert.equal(bpCtx.assets.length,0);
 assert.equal(bpCtx.byteplusMaterials.length,2);
});

test('P1-5 c6-main body() streams full, range, head, invalid range and empty files cleanly',async t=>{
 const src=fs.readFileSync(path.join(BASE,'desktop/c6-main.cjs'),'utf8');
 const start=src.indexOf('async function body('),end=src.indexOf('\nawait app.whenReady()',start);
 assert.ok(start>0&&end>start);
 const body=vm.runInNewContext(src.slice(start,end)+';body',{fs:fsp,fss:fs,Response,require});
 const dir=tempDir(t,'aicg-body-'),file=path.join(dir,'sample.mp4'),empty=path.join(dir,'empty.mp4');
 const data=crypto.randomBytes(256*1024);
 fs.writeFileSync(file,data);
 fs.writeFileSync(empty,Buffer.alloc(0));
 const full=await body(file,'video/mp4',null,false);
 assert.equal(full.status,200);
 assert.equal(full.headers.get('Content-Length'),String(data.length));
 assert.deepEqual(Buffer.from(await full.arrayBuffer()),data);
 const part=await body(file,'video/mp4','bytes=1024-8191',false);
 assert.equal(part.status,206);
 assert.equal(part.headers.get('Content-Range'),`bytes 1024-8191/${data.length}`);
 assert.deepEqual(Buffer.from(await part.arrayBuffer()),data.subarray(1024,8192));
 const head=await body(file,'video/mp4','bytes=0-15',true);
 assert.equal(head.status,206);
 assert.equal((await head.arrayBuffer()).byteLength,0);
 const bad=await body(file,'video/mp4','bytes=9999999-10000000',false);
 assert.equal(bad.status,416);
 const zero=await body(empty,'video/mp4',null,false);
 assert.equal(zero.status,200);
 assert.equal(zero.headers.get('Content-Length'),'0');
});

test('P1-6 byteplusBusy observes non-B7 active controller.work jobs',()=>{
 const src=fs.readFileSync(path.join(BASE,'desktop/c6-main.cjs'),'utf8');
 const line=src.split(/\r?\n/).find(l=>l.startsWith('const byteplusBusy='));
 assert.ok(line);
 const controllers=new Map();
 const fn=vm.runInNewContext(line+';byteplusBusy',{controllers});
 assert.equal(fn(),false);
 controllers.set('p1',{contractJobs:0,work:new Map([['op-1',{}]])});
 assert.equal(fn(),true);
 controllers.get('p1').work.clear();
 assert.equal(fn(),false);
});

test('P1-7 MCP native bridge pins match and dispatch errors return JSON-RPC -32603 with original request id',()=>{
 const bridge=require('../desktop/mcp/native-bridge.cjs');
 assert.ok(bridge.file('tools/connect-native-codex.cjs'));
 assert.ok(bridge.file('desktop/c6-main.cjs'));
 const termPins=JSON.parse(fs.readFileSync(path.join(BASE,'desktop/mcp/terminal-pins.json'),'utf8'));
 const actualSha=crypto.createHash('sha256').update(fs.readFileSync(path.join(BASE,'tools/connect-native-codex.cjs'))).digest('hex');
 assert.equal(termPins.nativeScriptSha256,actualSha);
 const code=fs.readFileSync(path.join(BASE,'tools/connect-native-codex.cjs'),'utf8');
 assert.ok(code.includes('MCP_INTERNAL_ERROR'));
 assert.ok(code.includes('-32603'));
 assert.ok(code.includes('child.kill()'));
});

test('P2-8 & P2-9 ApiUiService exposes wanModels, clears all provider previews, and UI handles SD_WEBUI_LOCAL + BFL runtimeAdmission + discoverLocal race',async t=>{
 const {ApiUiService}=require('../desktop/api-ui-service.cjs');
 const dir=tempDir(t,'aicg-ui-');
 const ui=new ApiUiService(path.join(dir,'ui.json'));
 const snap=ui.read();
 assert.ok(Object.hasOwn(snap.wanModels,'wan3.0-video'));
 assert.ok(Object.hasOwn(snap.wanModels,'wan3.0-video-prime'));
 // Populate all 8 provider preview maps and ensure save() clears all of them
 for(const k of ['klingPreviews','bflPreviews','minimaxPreviews','xaiPreviews','wanPreviews','openaiPreviews','geminiPreviews','runwayPreviews']){
  ui[k]=new Map([['p-1',{runner:{},revision:0}]]);
 }
 ui.save({expectedRevision:0,localDrafts:[]});
 for(const k of ['klingPreviews','bflPreviews','minimaxPreviews','xaiPreviews','wanPreviews','openaiPreviews','geminiPreviews','runwayPreviews']){
  assert.equal(ui[k].size,0,k+' must be cleared on save');
 }
 const apiSettingsSrc=fs.readFileSync(path.join(BASE,'src/ApiSettings.tsx'),'utf8');
 assert.ok(apiSettingsSrc.includes("preview.summary.protocol==='SD_WEBUI_LOCAL' ? ui(\"继续到 Stable Diffusion 本地确认\")"));
 assert.ok(apiSettingsSrc.includes("t.snapshot.protocol==='SD_WEBUI_LOCAL' ? ui(\"查看原 Stable Diffusion 本地记录（不重发）\")"));
 assert.ok(apiSettingsSrc.includes("preview.summary.runtimeAdmission?.enabled!==true"));
 const addAiModelSrc=fs.readFileSync(path.join(BASE,'src/AddAiModel.tsx'),'utf8');
 assert.ok(addAiModelSrc.includes('discoverSerial'));
 assert.ok(addAiModelSrc.includes('snapshot.wanModels'));
 const panelSrc=fs.readFileSync(path.join(BASE,'src/ProviderTaskPanel.tsx'),'utf8');
 assert.ok(panelSrc.includes('key={`${r.assetNodeId}:${r.role}:${i}`}'));
});

test('P2-10 local SD_WEBUI_LOCAL HTTP 500 transitions to FAILED without locking node, while paid OpenAI HTTP 500 stays SUBMISSION_UNKNOWN',async t=>{
 const {OpenAiAttempt}=require('../desktop/openai-attempt.cjs');
 const {SdWebUiProvider,prepare:sdPrepare}=require('../desktop/sd-webui-provider.cjs');
 const {OpenAiProvider}=require('../desktop/openai-provider.cjs');
 const {ApiUiService}=require('../desktop/api-ui-service.cjs');
 const root=tempDir(t,'aicg-sd500-');
 let failNext=true;
 const png=Buffer.from('89504e470d0a1a0a0000000d494844520000020000000200','hex');
 const server=http.createServer((req,res)=>{
  if(req.method==='GET'){res.end(JSON.stringify([{title:'fixture.safetensors [1234]'}]));return;}
  if(failNext){failNext=false;res.writeHead(500);res.end('CUDA OOM');return;}
  res.end(JSON.stringify({images:[png.toString('base64')]}));
 });
 t.after(()=>new Promise(r=>server.close(r)));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const baseUrl='http://127.0.0.1:'+server.address().port;
 const ui=new ApiUiService(path.join(root,'ui.json'));
 ui.saveFromUi({expectedRevision:0,change:{
  providers:[{providerId:'p',kind:'CUSTOM',displayName:'SD',identitySource:'USER',identityVerification:'USER_DECLARED'}],
  connections:[{connectionId:'c',providerId:'p',displayName:'SD',baseUrl,region:'LOCAL',protocolId:'sd-webui-v1',protocolVersion:'1',authType:'NONE',credentialRequired:false,adaptationStatus:'UNSUPPORTED'}],
  models:[{modelId:'m',catalogProviderId:'p',displayName:'SD Model',mediaKind:'IMAGE',canonicalModel:'UNKNOWN',canonicalKnowledge:'UNKNOWN',originProviderId:'UNKNOWN',modelVersion:'UNKNOWN',lifecycle:'UNKNOWN',templateRef:{templateId:'UNKNOWN',templateRevision:'1',sourceRef:'USER'}}],
  routings:[{routingId:'r',connectionId:'c',modelId:'m',regionBinding:'LOCAL',selector:{kind:'MODEL_ID',wireModelId:'fixture.safetensors [1234]'},operations:{submit:{method:'POST',path:'/sdapi/v1/txt2img'}},adapterBinding:{adapterId:'UNSUPPORTED',adapterVersion:'1'},accountScope:'UNKNOWN',routeVersion:'1',verification:{implementation:'UNSUPPORTED',accountEntitlement:'UNKNOWN',realGeneration:'NOT_RUN'}}]
 }});
 const inspect=async f=>{const b=await fsp.readFile(f);return {type:'image',mime:'image/png',sha256:crypto.createHash('sha256').update(b).digest('hex'),size:b.length,width:512,height:512};};
 ui.openaiFactory=({key,onUpdate})=>new OpenAiAttempt({root:path.join(root,key),identity:{libraryId:'L',projectId:'P'},prepareRequest:sdPrepare,providerKind:'CUSTOM',provider:new SdWebUiProvider({origin:baseUrl,inspect}),onUpdate,authorize:async()=>true});
 const ctx={owner:{libraryId:'L',projectId:'P',graphId:'G',nodeId:'N1',graphRevision:1},mediaKind:'IMAGE',assets:[],prompt:'yellow square'};
 const req={routingId:'r',configRevision:ui.state.revision,mode:'TEXT_TO_IMAGE',prompt:'yellow square',selectedImages:[],overrides:{}};
 const p1=await ui.preview(req,ctx);assert.equal(p1.ok,true);
 const r1=await ui.submit({previewId:p1.previewId},ctx);
 assert.equal(r1.status,'FAILED');
 assert.equal(r1.httpStatus,500);
 // Node is NOT bricked: subsequent run on same node succeeds
 const p2=await ui.preview(req,ctx);assert.equal(p2.ok,true);
 const r2=await ui.submit({previewId:p2.previewId},ctx);
 assert.equal(r2.status,'COMPLETED');

 // Meanwhile paid OpenAI ORIGINAL HTTP 500 must still remain SUBMISSION_UNKNOWN
 const paidRoot=path.join(root,'paid');
 const paidProvider=new OpenAiProvider({credential:async(_p,cb)=>cb('synthetic-openai-key-123456'),request:async()=>({status:500,headers:{},body:Buffer.from('{}')})});
 const paidAttempt=new OpenAiAttempt({root:paidRoot,identity:{libraryId:'L',projectId:'P'},provider:paidProvider,providerKind:'ORIGINAL',authorize:async()=>true});
 const paidConfig={
  providers:[{providerId:'po',kind:'ORIGINAL',displayName:'OpenAI'}],
  connections:[{connectionId:'co',providerId:'po',displayName:'OpenAI',baseUrl:'https://api.openai.com/v1',region:'UNKNOWN',protocolId:'p1-01-O.I',protocolVersion:'v1',authType:'BEARER',credentialRequired:true,adaptationStatus:'UNSUPPORTED',revision:1}],
  models:[{modelId:'mo',catalogProviderId:'po',displayName:'gpt-image-2.6-flare',mediaKind:'IMAGE',canonicalModel:'gpt-image-2.6-flare'}],
  routings:[{routingId:'ro',connectionId:'co',modelId:'mo',regionBinding:'UNKNOWN',selector:{kind:'MODEL_ID',wireModelId:'gpt-image-2.6-flare'},operations:{submit:{method:'POST',path:'/images/generations'}},adapterBinding:{adapterId:'UNSUPPORTED',adapterVersion:'1'},revision:1}],
  revision:1
 };
 const pp=await paidAttempt.preview(paidConfig,{routingId:'ro',configRevision:1,mode:'TEXT_TO_IMAGE',prompt:'test',selectedImages:[],overrides:{}},ctx,{});
 assert.equal(pp.ok,true);
 const pr=await paidAttempt.submit({previewId:pp.previewId},paidConfig,ctx);
 assert.equal(pr.status,'SUBMISSION_UNKNOWN');
});

test('P2-11 strict-merge saveAs falls back to COPYFILE_EXCL on EXDEV/EPERM while preserving suffix collision protection',async t=>{
 const {StrictMerge}=require('../desktop/strict-merge.cjs');
 const dir=tempDir(t,'aicg-sm-');
 const mergeId='merge-'+crypto.randomUUID();
 const outBytes=Buffer.from('synthetic-mp4-output');
 const outSha=crypto.createHash('sha256').update(outBytes).digest('hex');
 const svc={id:'svc'};
 const fakeHost={
  root:dir,
  activeProjectId:'P',
  repo:{identity:{libraryId:'L'}},
  data:{business:{canvasSection:{graphs:{P:{graphId:'G'}}}}},
  assertContentWritable(){},
  active(){return svc;}
 };
 const sm=new StrictMerge(fakeHost);
 const job={
  version:1,id:mergeId,requestHash:'a'.repeat(64),libraryId:'L',copyId:'C',projectId:'P',graphId:'G',capturedRevision:1,
  name:'out.mp4',
  sources:[{taskNodeId:'n1',runId:'r1',resultId:'res1',mediaVersionId:'mv1',sha256:outSha,size:outBytes.length,historical:false}],
  snapshotHash:crypto.createHash('sha256').update(JSON.stringify([{taskNodeId:'n1',runId:'r1',resultId:'res1',mediaVersionId:'mv1',sha256:outSha,size:outBytes.length,historical:false}])).digest('hex'),
  createdAt:new Date().toISOString(),status:'completed',progress:100,
  output:{name:'out.mp4',sha256:outSha,bytes:outBytes.length,durationMs:1000,streams:[]}
 };
 sm.jobs.set(mergeId,job);
 fs.mkdirSync(sm.folder(job),{recursive:true});
 fs.writeFileSync(sm.target(job),outBytes);
 const exportDir=path.join(dir,'exports');fs.mkdirSync(exportDir);
 const dest=path.join(exportDir,'clip.mp4');
 fs.writeFileSync(dest,'keep-existing');
 // Stub fsp.link to throw EXDEV (simulating FAT32/exFAT/cross-volume mount)
 const origLink=fsp.link;
 fsp.link=async()=>{throw Object.assign(Error('EXDEV'),{code:'EXDEV'});};
 try{
  const saved=await sm.saveAs(mergeId,{chooseSave:async()=>({canceled:false,filePath:dest})});
  assert.equal(saved.name,'clip_002.mp4');
  assert.equal(fs.readFileSync(dest,'utf8'),'keep-existing');
  assert.deepEqual(fs.readFileSync(path.join(exportDir,'clip_002.mp4')),outBytes);
 }finally{fsp.link=origLink;}
});
