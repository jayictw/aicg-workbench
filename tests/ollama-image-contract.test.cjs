'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {OLLAMA_PROTOCOL,OLLAMA_LABEL,OLLAMA_MODEL,prepareOllama,SdWebUiProvider}=require('../desktop/sd-webui-provider.cjs');
const connection={providerId:'p',connectionId:'c',protocolId:'ollama-image-0.15.0',protocolVersion:'0.15.0',baseUrl:'http://127.0.0.1:11434',authType:'NONE',credentialRequired:false,region:'LOCAL',revision:1,displayName:'Ollama fixture'};
const routing={routingId:'r',modelId:'m',connectionId:'c',regionBinding:'LOCAL',selector:{kind:'MODEL_ID',wireModelId:'x/z-image-turbo:latest'},operations:{submit:{method:'POST',path:'/api/generate'}},adapterBinding:{adapterId:'UNSUPPORTED',adapterVersion:'1'},revision:1};
const config={connections:[connection],providers:[{providerId:'p',kind:'CUSTOM',displayName:'Ollama'}],models:[{modelId:'m',catalogProviderId:'p',mediaKind:'IMAGE',displayName:'Z-Image fixture'}],routings:[routing],revision:1};
const req={routingId:'r',mode:'TEXT_TO_IMAGE',prompt:'Synthetic yellow square',selectedImages:[],overrides:{}},ctx={mediaKind:'IMAGE',owner:{}},mac={platform:'darwin',arch:'arm64'};
test('older official Ollama image request is pinned by model, version, operating system and one local output',async()=>{
 assert.equal(OLLAMA_PROTOCOL,connection.protocolId);assert.equal(OLLAMA_MODEL,routing.selector.wireModelId);
 const p=await prepareOllama(config,req,ctx,{},mac);assert.equal(p.ok,true,p.code);assert.equal(p.summary.protocol,OLLAMA_LABEL);
 const wire=JSON.parse(p.requestJson);
 assert.deepEqual(wire,{model:OLLAMA_MODEL,prompt:req.prompt,width:512,height:512,steps:9,stream:false});
 assert.equal((await prepareOllama(config,req,ctx,{}, {platform:'win32',arch:'x64'})).code,'OLLAMA_IMAGE_PLATFORM');
 assert.equal((await prepareOllama(config,req,ctx,{}, {platform:'darwin',arch:'x64'})).code,'OLLAMA_IMAGE_PLATFORM');
 assert.equal((await prepareOllama(config,{...req,selectedImages:[{assetId:'x'}]},ctx,{},mac)).code,'MODE_UNSUPPORTED');
 assert.equal((await prepareOllama({...config,routings:[{...routing,selector:{kind:'MODEL_ID',wireModelId:'x/z-image-turbo:cloud'}}]},req,ctx,{},mac)).code,'OLLAMA_IMAGE_MODEL');
});
test('preflight refuses a newer release, remote model and text-only model before generation',async()=>{
 const p=await prepareOllama(config,req,ctx,{},mac),seen=[];
 let version='0.40.15',metadata={capabilities:['image']};
 const provider=new SdWebUiProvider({origin:connection.baseUrl,protocol:OLLAMA_PROTOCOL,...mac,request:async(url,call)=>{
  const path=new URL(url).pathname;
  seen.push([call.method,path]);
  return {status:200,payload:path==='/api/version'?{version}:metadata};
 }});
 await assert.rejects(provider.preflight(p),{code:'OLLAMA_IMAGE_VERSION'});
 assert.deepEqual(seen,[['GET','/api/version']]);version='0.15.0';
 metadata={capabilities:['image'],remote_host:'https://not-used.invalid'};
 await assert.rejects(provider.preflight(p),{code:'OLLAMA_IMAGE_MODEL'});
 metadata={capabilities:['completion']};
 await assert.rejects(provider.preflight(p),{code:'OLLAMA_IMAGE_MODEL'});
 assert.ok(!seen.some(([,p])=>p==='/api/generate'));
});
test('the version-gated JSON wire accepts only a final image for the requested local model',async()=>{
 const p=await prepareOllama(config,req,ctx,{},mac),seen=[];
 let result={model:OLLAMA_MODEL,done:true,done_reason:'stop',image:'iVBORw0KGgo='};
 const provider=new SdWebUiProvider({origin:connection.baseUrl,protocol:OLLAMA_PROTOCOL,...mac,request:async(url,call)=>{
  const path=new URL(url).pathname;seen.push([call.method,path,call.body]);
  return {status:200,payload:path==='/api/version'?{version:'0.15.0'}:path==='/api/show'?{capabilities:['image']}:result};
 }});
 await provider.preflight(p);
 assert.equal((await provider.submit(p,provider.binding())).hasOutput,true);
 assert.deepEqual(seen.map(x=>x.slice(0,2)),[['GET','/api/version'],['POST','/api/show'],['POST','/api/generate']]);
 assert.deepEqual(JSON.parse(seen[1][2]),{model:OLLAMA_MODEL});
 assert.equal(seen[2][2],p.requestJson);
 result={model:OLLAMA_MODEL,done:false,completed:5,total:20};
 await assert.rejects(provider.submit(p,provider.binding()),{code:'OLLAMA_IMAGE_OUTPUT'});
});

test('Apple Silicon contract is projected to the workbench and the shared confirmation journals exactly one generation',async t=>{
 const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
 // Simulate the platform for contract selection in this isolated test process.
 const platform=Object.getOwnPropertyDescriptor(process,'platform'),arch=Object.getOwnPropertyDescriptor(process,'arch');
 Object.defineProperty(process,'platform',{...platform,value:mac.platform});
 Object.defineProperty(process,'arch',{...arch,value:mac.arch});
 t.after(()=>{Object.defineProperty(process,'platform',platform);Object.defineProperty(process,'arch',arch);});
 const {ApiUiService}=require('../desktop/api-ui-service.cjs'),{OpenAiAttempt}=require('../desktop/openai-attempt.cjs');
 const root=fs.mkdtempSync(path.join(process.cwd(),'ollama-ui-contract-')),file=path.join(root,'settings.json');
 const owner={libraryId:'library',projectId:'project',graphId:'graph',nodeId:'task',graphRevision:1},context={owner,mediaKind:'IMAGE',assets:[],prompt:req.prompt},calls=[];
 const bytes=Buffer.from('89504e470d0a1a0a0000000d494844520000020000000200','hex'),hash=value=>crypto.createHash('sha256').update(value).digest('hex');
 let approved=false;
 const boot=()=>{
  const ui=new ApiUiService(file);
  ui.openaiFactory=({key,onUpdate})=>new OpenAiAttempt({root:path.join(root,key),identity:{libraryId:owner.libraryId,projectId:owner.projectId},providerKind:'CUSTOM',prepareRequest:prepareOllama,onUpdate,authorize:async()=>approved,provider:new SdWebUiProvider({
   origin:connection.baseUrl,protocol:OLLAMA_PROTOCOL,
   inspect:async p=>{const b=fs.readFileSync(p);return {type:'image',mime:'image/png',width:512,height:512,size:b.length,sha256:hash(b)};},
   request:async(url,options)=>{
    const route=new URL(url).pathname;calls.push([options.method,route]);
    return {status:200,payload:route==='/api/version'?{version:'0.15.0'}:route==='/api/show'?{capabilities:['image']}:{done:true,done_reason:'stop',model:OLLAMA_MODEL,image:bytes.toString('base64')}};
   }
  })});
  return ui;
 };
 const ui=boot();
 ui.saveFromUi({expectedRevision:0,change:{
  providers:[{...config.providers[0],identitySource:'USER',identityVerification:'USER_DECLARED'}],
  connections:[{...connection,adaptationStatus:'UNSUPPORTED'}],
  models:[{...config.models[0],canonicalModel:'UNKNOWN',canonicalKnowledge:'UNKNOWN',originProviderId:'UNKNOWN',modelVersion:'UNKNOWN',lifecycle:'UNKNOWN',templateRef:{templateId:'UNKNOWN',templateRevision:'1',sourceRef:'USER'}}],
  routings:[{...routing,accountScope:'UNKNOWN',routeVersion:'1',verification:{implementation:'UNSUPPORTED',accountEntitlement:'UNKNOWN',realGeneration:'NOT_RUN'}}],
 }});
 assert.deepEqual(Object.keys(ui.read().routeCapabilities.r??{}),['TEXT_TO_IMAGE']);
 const preview=()=>ui.preview({...req,configRevision:ui.state.revision},context);
 const blocked=await preview();assert.equal(blocked.ok,true,blocked.code);
 assert.ok(blocked.summary.reference.sources.every(url=>url.includes('ollama/ollama')));
 await assert.rejects(ui.submit({previewId:blocked.previewId},context),{code:'OPENAI_CONFIRMATION_CANCELLED'});
 assert.deepEqual(calls,[]);
 approved=true;
 const prepared=await preview(),done=await ui.submit({previewId:prepared.previewId},context);
 assert.equal(done.status,'COMPLETED');assert.equal(done.snapshot.protocol,OLLAMA_LABEL);
 assert.match(done.diagnostic,/Ollama/);
 assert.equal(done.result.sha256,hash(bytes));
 assert.deepEqual(calls,[['GET','/api/version'],['POST','/api/show'],['POST','/api/generate']]);
 await assert.rejects(async()=>ui.submit({previewId:prepared.previewId},context),{code:'PREVIEW_STALE'});
 const reopened=await boot().recover({operationId:done.operationId},context);
 assert.equal(reopened.result.sha256,done.result.sha256);assert.equal(calls.length,3);
});
