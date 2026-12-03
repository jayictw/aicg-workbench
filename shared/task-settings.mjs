// Applied task state. Provider transport/credentials and final input contracts stay in main.
import {IMAGE_UI_MODES,imageIdentity,imageUiOptions} from './byteplus-image-ui.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
const exact=(x,keys)=>{if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!keys.includes(k)))fail('TASK_SETTINGS_INVALID');};
const id=x=>{if(typeof x!=='string'||!/^[-a-zA-Z0-9]{1,90}$/.test(x))fail('TASK_SETTINGS_INVALID');};
export function validateTaskModel(m){exact(m,['version','routingId','modelId','connectionId','inputKind']);if(m.inputKind!==undefined&&!['byteplus-video','byteplus-image','provider'].includes(m.inputKind))fail('TASK_SETTINGS_INVALID');if(m.version!==1)fail('TASK_SETTINGS_INVALID');for(const k of ['routingId','modelId','connectionId'])id(m[k]);return m;}
export function validateImageSelection(v){
 exact(v,['version','mode','selections','parameters','edit']);if(v.version!==1||!IMAGE_UI_MODES.includes(v.mode)||!Array.isArray(v.selections)||v.selections.length>10)fail('BP_IMAGE_INPUT');
 const seen=new Set();v.selections.forEach((r,i)=>{exact(r,['assetNodeId','mediaVersionId','contentSha256','sequenceIndex']);id(r.assetNodeId);id(r.mediaVersionId);if(!/^[a-f0-9]{64}$/.test(r.contentSha256)||r.sequenceIndex!==i||seen.has(r.assetNodeId))fail('BP_IMAGE_INPUT');seen.add(r.assetNodeId);});
 if(v.mode==='TEXT_TO_IMAGE'&&v.selections.length)fail('BP_IMAGE_INPUT');
 const o=imageUiOptions({},v.parameters,v.mode),z=o.size;exact(z,z.kind==='tier'?['kind','value']:['kind','width','height']);
 if(z.kind==='tier'){if(!['1K','1.5K','2K',...(v.mode==='LAYER_DECOMPOSITION'?['auto']:[])].includes(z.value))fail('BP_IMAGE_SIZE');}
 else if(v.mode==='LAYER_DECOMPOSITION'||![z.width,z.height].every(x=>Number.isSafeInteger(x)&&x>=15&&x<=100000)||z.width*z.height<921600||z.width*z.height>4624220||z.width/z.height<1/16||z.width/z.height>16)fail('BP_IMAGE_SIZE');
 exact(o.optimize_prompt_options,['mode']);if(!['png','jpeg'].includes(o.output_format)||!['url','b64_json'].includes(o.response_format)||!['opaque','transparent'].includes(o.background)||typeof o.watermark!=='boolean'||!['standard','fast'].includes(o.optimize_prompt_options.mode)||o.background==='transparent'&&o.output_format!=='png')fail('BP_IMAGE_OUTPUT');
 if(v.edit!==undefined){exact(v.edit,['assetNodeId','mediaVersionId','contentSha256','marks']);if(v.mode!=='INTERACTIVE_EDIT'||!v.selections.some(r=>imageIdentity(r)===imageIdentity(v.edit))||!Array.isArray(v.edit.marks)||v.edit.marks.length>64)fail('BP_IMAGE_EDIT');for(const m of v.edit.marks){exact(m,['kind','coordinates']);const n=m.kind==='point'?2:m.kind==='bbox'?4:0;if(!n||m.coordinates?.length!==n||m.coordinates.some(x=>!Number.isInteger(x)||x<0||x>999)||n===4&&(m.coordinates[0]>=m.coordinates[2]||m.coordinates[1]>=m.coordinates[3]))fail('BP_IMAGE_EDIT');}}
 return v;
}
/** @param {{mode:string,selections?:any[],parameters:any,edit?:any}} input */
export function compactImageSelection({mode,selections=[],parameters,edit}){const v={version:1,mode,selections:(mode==='TEXT_TO_IMAGE'?[]:selections).map((r,i)=>({assetNodeId:r.assetNodeId,mediaVersionId:r.mediaVersionId,contentSha256:r.contentSha256,sequenceIndex:i})),parameters:structuredClone(parameters)};if(mode==='INTERACTIVE_EDIT'&&edit)v.edit={assetNodeId:edit.assetNodeId,mediaVersionId:edit.mediaVersionId,contentSha256:edit.contentSha256,marks:structuredClone(edit.marks)};validateImageSelection(v);return v;}
function ownsCurrentImage(g,p){const n=g.nodes.find(n=>n.id===p.assetNodeId),m=g.mediaVersions[p.mediaVersionId];if(!n||!m||m.type!=='image'||m.sha256!==p.contentSha256)return false;if(n.kind==='asset.image')return typeof m.assetId==='string'&&!!m.assetId&&!m.resultId&&n.payload.assetId===m.assetId&&n.payload.mediaVersionId===p.mediaVersionId;if(n.kind==='generate.image'&&typeof m.resultId==='string'&&m.resultId&&n.payload.selectedResultId===m.resultId){const r=g.results[m.resultId];return !!r?.acceptance&&r.mediaStatus==='ready'&&r.producerNodeId===n.id&&r.mediaVersionId===p.mediaVersionId;}return false;}
export function validateCurrentImageSelection(g,nodeId,v){validateImageSelection(v);if(v.mode!=='TEXT_TO_IMAGE'&&!v.selections.length||v.mode==='LAYER_DECOMPOSITION'&&v.selections.length!==1||v.mode==='INTERACTIVE_EDIT'&&!v.edit?.marks.length)fail('BP_IMAGE_INPUT');for(const p of v.selections)if(!ownsCurrentImage(g,p))fail('BP_MEDIA_VERSION_CHANGED');return v;}
export function imageSelectionUi(g,nodeId,materials=[]){const n=g.nodes.find(n=>n.id===nodeId),v=n?.payload.imageInputSelection;if(!v)return {mode:'TEXT_TO_IMAGE',picks:[],parameters:null,edit:null};validateImageSelection(v);const picks=v.selections.map(p=>{const r=materials.find(m=>imageIdentity(m.imageReference)===imageIdentity(p))?.imageReference;return r?{...r,sequenceIndex:p.sequenceIndex}:{...p,unavailable:true};});const edit=v.edit?{...(picks.find(p=>imageIdentity(p)===imageIdentity(v.edit))??v.edit),marks:structuredClone(v.edit.marks)}:null;return {...structuredClone(v),picks,edit};}
export function modelChoice(config,id){const route=config.routings.find(r=>r.routingId===id);if(!route)return null;const model=config.models.find(m=>m.modelId===route.modelId),connection=config.connections.find(c=>c.connectionId===route.connectionId);if(!model||!connection)return null;const aliases=config.connections.filter(c=>c.displayName===connection.displayName&&c.region===connection.region).map(c=>c.connectionId).sort(),connectionLabel=(connection.displayName??'')+(aliases.length>1?' #'+(aliases.indexOf(connection.connectionId)+1):''),region=connection.region&&connection.region!=='UNKNOWN'?connection.region:'';return {route,model,connection,connectionLabel,binding:{version:1,routingId:id,modelId:model.modelId,connectionId:connection.connectionId,inputKind:connection.protocolId==='p1-01-BP.V'?'byteplus-video':connection.protocolId==='p1-01-BP.I'?'byteplus-image':'provider'},label:[model.displayName,connectionLabel,region].filter(Boolean).join(' · ')};}

export function trimImageSelection(v,keep){if(!v)return v;const selections=v.selections.filter(keep).map((p,i)=>({...p,sequenceIndex:i})),edit=v.edit&&selections.some(p=>imageIdentity(p)===imageIdentity(v.edit))?v.edit:undefined;const next={...v,selections};if(edit)next.edit=edit;else delete next.edit;return next;}

export const PROVIDER_INPUT_MODES=['TEXT_TO_IMAGE','IMAGE_REFERENCE','TEXT_TO_VIDEO','FIRST_FRAME','FIRST_LAST_FRAME','MULTI_REFERENCE'];
export function validateProviderSelection(v){exact(v,['version','mode','selections','parameters','defaults']);if(v.version!==1||!PROVIDER_INPUT_MODES.includes(v.mode)||!Array.isArray(v.selections)||v.selections.length>30)fail('TASK_SETTINGS_INVALID');const seen=new Set();v.selections.forEach((r,i)=>{exact(r,['assetNodeId','mediaVersionId','contentSha256','role','sequenceIndex']);id(r.assetNodeId);id(r.mediaVersionId);const dedupeKey=v.mode==='FIRST_LAST_FRAME'?`${r.assetNodeId}:${r.role}`:r.assetNodeId;if(!/^[a-f0-9]{64}$/.test(r.contentSha256)||!['FIRST_FRAME','LAST_FRAME','REFERENCE'].includes(r.role)||seen.has(dedupeKey)||r.sequenceIndex!==i)fail('TASK_SETTINGS_INVALID');seen.add(dedupeKey);});if(v.defaults!==undefined)validateProviderParameters(v.defaults);validateProviderParameters(v.parameters);if(v.mode.startsWith('TEXT_')&&v.selections.length)fail('TASK_SETTINGS_INVALID');return v;}
function validateProviderParameters(parameters){exact(parameters,Object.keys(parameters??{}));if(Object.keys(parameters).length>64)fail('TASK_SETTINGS_INVALID');for(const [k,x]of Object.entries(parameters)){if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k)||/^(?:model|selector|providerId|connectionId|routingId|baseUrl|auth|headers|api.?key|token|secret|credential|method|path|outputCount|n$|output_count)/i.test(k)||!['string','number','boolean'].includes(typeof x)||typeof x==='string'&&(x.length>2048||x.includes('\0'))||typeof x==='number'&&!Number.isFinite(x))fail('TASK_SETTINGS_INVALID');}}
export function validateCurrentProviderSelection(g,nodeId,v){validateProviderSelection(v);const n=g.nodes.find(n=>n.id===nodeId);if(n?.kind==='generate.image'&&!v.mode.includes('IMAGE')||n?.kind==='generate.video'&&v.mode.includes('IMAGE'))fail('MODEL_MEDIA_MISMATCH');for(const p of v.selections)if(!ownsCurrentImage(g,p))fail('BP_MEDIA_VERSION_CHANGED');if(v.mode==='FIRST_FRAME'&&(v.selections.length!==1||v.selections[0].role!=='FIRST_FRAME')||v.mode==='FIRST_LAST_FRAME'&&(v.selections.length!==2||!['FIRST_FRAME','LAST_FRAME'].every(role=>v.selections.some(r=>r.role===role)))||['IMAGE_REFERENCE','MULTI_REFERENCE'].includes(v.mode)&&!v.selections.length)fail('ROLE_CARDINALITY');return v;}
export function taskSettingsKey(n){return JSON.stringify([n?.payload.taskModel,n?.payload.videoInputSelection,n?.payload.imageInputSelection,n?.payload.providerInputSelection]);}

// One task snapshot carries inherited user defaults and explicit edits separately, so
// the existing adapter can preserve its default/override semantics (e.g. BFL sizes).
export function providerTaskValues(cap,defaults={},overrides={},dimensionMode){const inherited=structuredClone(defaults),explicit=structuredClone(overrides);const isMiniMaxSize=Boolean(cap?.parameters?.size&&cap?.parameters?.area);if(isMiniMaxSize){if(dimensionMode==='custom'){for(const k of ['area','aspect_ratio']){delete inherited[k];delete explicit[k];}}else if(dimensionMode==='preset'){delete inherited.size;delete explicit.size;}}else{if(dimensionMode==='custom'){for(const k of ['resolution','aspect_ratio']){delete inherited[k];delete explicit[k];}}else if(dimensionMode==='preset'){for(const k of ['width','height']){delete inherited[k];delete explicit[k];}}}const values={...cap?.defaults,...inherited,...explicit};if(isMiniMaxSize){if(dimensionMode==='custom'){delete values.area;delete values.aspect_ratio;}}else{if(dimensionMode==='custom'){delete values.resolution;delete values.aspect_ratio;}else if(dimensionMode==='preset'){delete values.width;delete values.height;}}return {defaults:inherited,overrides:explicit,values};}

// Derive default provider mode and image selections from wired canvas ports
// (firstFrame / lastFrame / reference) so canvas wiring directly drives generation.
const REF_EDGE_ROLES=new Set(['reference','product','character','scene','style','studio']);
export function providerSelectionFromGraph(g,nodeId,routeCaps=null){
 const n=g?.nodes?.find(x=>x.id===nodeId);
 if(!n||!n.kind?.startsWith('generate.'))return {recommendedMode:null,selectionsByMode:{},wiredAssetIds:[],hasWiredImages:false,staleWiredEdges:[],hasStaleWiredEdges:false,signature:''};
 const isImage=n.kind==='generate.image';
 const edges=(g.edges??[]).filter(e=>e.target?.nodeId===nodeId&&e.binding?.mediaRef?.mediaVersionId).sort((a,b)=>(a.inputOrder??0)-(b.inputOrder??0)||String(a.id).localeCompare(String(b.id)));
 const staleWiredEdges=[];
 const currentImageVersionOf=source=>{
  if(!source)return null;
  if(source.kind==='asset.image'){
   const m=g.mediaVersions?.[source.payload?.mediaVersionId];
   return m&&m.type==='image'&&m.assetId===source.payload?.assetId&&!m.resultId?source.payload.mediaVersionId:null;
  }
  if(source.kind==='generate.image'&&source.payload?.selectedResultId){
   const r=g.results?.[source.payload.selectedResultId];
   const m=r?.acceptance&&r.mediaStatus==='ready'?g.mediaVersions?.[r.mediaVersionId]:null;
   return m&&m.type==='image'&&m.resultId===r.id?r.mediaVersionId:null;
  }
  return null;
 };
 const toPick=(e,role)=>{
  const mid=e.binding.mediaRef.mediaVersionId,m=g.mediaVersions?.[mid];
  if(!m||m.type!=='image'||!/^[a-f0-9]{64}$/.test(m.sha256??''))return null;
  const p={assetNodeId:e.source.nodeId,mediaVersionId:mid,contentSha256:m.sha256,role,sequenceIndex:0};
  if(ownsCurrentImage(g,p))return p;
  const src=g.nodes?.find(x=>x.id===e.source.nodeId);
  const currentMid=currentImageVersionOf(src);
  if(currentMid&&currentMid!==mid){
   staleWiredEdges.push({edgeId:e.id,sourceNodeId:e.source.nodeId,sourceLabel:src?.label??src?.humanCode??e.source.nodeId,role:e.role,pinnedMediaVersionId:mid,currentMediaVersionId:currentMid});
  }
  return null;
 };
 let firstFrame=null,lastFrame=null;
 const refs=[],seenRef=new Set(),sigParts=[],wiredIds=new Set();
 for(const e of edges){
  if(e.role==='firstFrame'){const p=toPick(e,'FIRST_FRAME');if(p&&!firstFrame){firstFrame=p;wiredIds.add(p.assetNodeId);sigParts.push('F:'+p.assetNodeId+':'+p.mediaVersionId);}}
  else if(e.role==='lastFrame'){const p=toPick(e,'LAST_FRAME');if(p&&!lastFrame){lastFrame=p;wiredIds.add(p.assetNodeId);sigParts.push('L:'+p.assetNodeId+':'+p.mediaVersionId);}}
  else if(REF_EDGE_ROLES.has(e.role)){const p=toPick(e,'REFERENCE');if(p&&!seenRef.has(p.assetNodeId)){seenRef.add(p.assetNodeId);refs.push({...p,sequenceIndex:refs.length});wiredIds.add(p.assetNodeId);sigParts.push('R:'+p.assetNodeId+':'+p.mediaVersionId);}}
 }
 for(const st of staleWiredEdges){sigParts.push('S:'+st.edgeId+':'+st.pinnedMediaVersionId+'->'+st.currentMediaVersionId);}
 const allow=m=>!routeCaps||Object.hasOwn(routeCaps,m);
 const selectionsByMode={};
 if(isImage){
  const all=[...refs,...[firstFrame,lastFrame].filter(Boolean).filter(p=>!seenRef.has(p.assetNodeId))].map((p,i)=>({...p,role:'REFERENCE',sequenceIndex:i}));
  if(all.length)selectionsByMode.IMAGE_REFERENCE=all;
  return {recommendedMode:all.length&&allow('IMAGE_REFERENCE')?'IMAGE_REFERENCE':null,selectionsByMode,wiredAssetIds:[...wiredIds],hasWiredImages:all.length>0,staleWiredEdges,hasStaleWiredEdges:staleWiredEdges.length>0,signature:sigParts.join('|')};
 }
 if(firstFrame)selectionsByMode.FIRST_FRAME=[{...firstFrame,sequenceIndex:0}];
 if(firstFrame||lastFrame)selectionsByMode.FIRST_LAST_FRAME=[firstFrame,lastFrame].filter(Boolean).map((p,i)=>({...p,sequenceIndex:i}));
 const multi=refs.length?refs:[firstFrame,lastFrame].filter(Boolean).map((p,i)=>({...p,role:'REFERENCE',sequenceIndex:i}));
 if(multi.length)selectionsByMode.MULTI_REFERENCE=multi;
 let recommendedMode=null;
 if(firstFrame&&lastFrame&&allow('FIRST_LAST_FRAME'))recommendedMode='FIRST_LAST_FRAME';
 else if(firstFrame&&allow('FIRST_FRAME'))recommendedMode='FIRST_FRAME';
 else if(refs.length&&allow('MULTI_REFERENCE'))recommendedMode='MULTI_REFERENCE';
 else if(refs.length===1&&allow('FIRST_FRAME')){recommendedMode='FIRST_FRAME';selectionsByMode.FIRST_FRAME=[{...refs[0],role:'FIRST_FRAME',sequenceIndex:0}];}
 return {recommendedMode,selectionsByMode,wiredAssetIds:[...wiredIds],hasWiredImages:wiredIds.size>0,staleWiredEdges,hasStaleWiredEdges:staleWiredEdges.length>0,signature:sigParts.join('|')};
}
