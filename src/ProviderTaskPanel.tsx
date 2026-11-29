import {TaskRequestReview} from './TaskRequestReview';
import React,{useEffect,useRef,useState} from 'react';
import {ui,uiFeedback,uiDetails,useUiLocale} from '../shared/ui-locale.mjs';
import {modelChoice,taskSettingsKey,validateProviderSelection,providerTaskValues,providerSelectionFromGraph} from '../shared/task-settings.mjs';
import {useTaskFields,discardTaskFields} from './task-drafts';
type Any=Record<string,any>;
const names:Any={TEXT_TO_IMAGE:'文字生成图片',IMAGE_REFERENCE:'参考图生成图片',TEXT_TO_VIDEO:'文字生成视频',FIRST_FRAME:'首帧生成视频',FIRST_LAST_FRAME:'首尾帧生成视频',MULTI_REFERENCE:'多参考图生成视频'};
const roleLabels:Any={FIRST_FRAME:'首帧',LAST_FRAME:'尾帧',REFERENCE:'参考图'};
async function value(p:Promise<any>){const r=await p;if(!r.ok)throw r.error;return r.value;}
export function ProviderTaskPanel({g,nodeId,routeId,snapshot,disabled,dock=false,onApply,onDraft}:Any){useUiLocale(React);const n=g.nodes.find((n:Any)=>n.id===nodeId),form=useTaskFields((n.kind==='generate.video'?'video':'image')+'|'+g.projectId+'|'+g.graphId+'|'+nodeId,{route:'',inputDirty:false,providerModes:{} as Any,providerBank:{} as Record<string,Any[]>,providerParams:{} as Any,providerDimensions:{} as Any,baseSelectionKey:''}),[context,setContext]=useState<Any|null>(null),[preview,setPreview]=useState<Any|null>(null),[error,setError]=useState(''),[resultNotice,setResultNotice]=useState(''),[busy,setBusy]=useState(false),loadEpoch=useRef(0),epoch=useRef(0),lastWiredSig=useRef<string|null>(null),lastRouteScope=useRef(''),routeCaps=snapshot.routeCapabilities?.[routeId],modes=Object.keys(routeCaps??{}).filter(m=>Object.hasOwn(names,m)),wired=providerSelectionFromGraph(g,nodeId,routeCaps),wiredIds=new Set(wired.wiredAssetIds),mode=form.state.providerModes[routeId]??modes[0]??'',cap=routeCaps?.[mode],paramKey=routeId+'|'+mode,selected=form.state.providerBank[paramKey]??[],explicit=form.state.providerParams[paramKey]??{},savedDefaults=n.payload.taskModel?.routingId===routeId&&n.payload.providerInputSelection?.defaults!==undefined?n.payload.providerInputSelection.defaults:snapshot.defaults?.[routeId]??{},dimensionChoice=!!cap?.parameters?.resolution&&!!cap?.parameters?.aspect_ratio&&!!cap?.parameters?.width&&!!cap?.parameters?.height,dimensionMode=dimensionChoice?(form.state.providerDimensions[paramKey]??((explicit.width??savedDefaults.width)!==undefined?'custom':'preset')):undefined,parts=providerTaskValues(cap,savedDefaults,explicit,form.state.providerDimensions[paramKey]),parameters=parts.values,key=taskSettingsKey(n),locked=disabled||busy||!context;
 const target=()=>({projectId:g.projectId,graphId:g.graphId,nodeId,expectedRevision:g.revision});
 useEffect(()=>{
  const ticket=++loadEpoch.current;epoch.current++;let live=true;setPreview(null);
  const scopeKey=g.projectId+'|'+g.graphId+'|'+nodeId+'|'+routeId;
  const scopeChanged=lastRouteScope.current!==scopeKey;
  const wiredChanged=!scopeChanged&&lastWiredSig.current!==null&&lastWiredSig.current!==wired.signature;
  lastRouteScope.current=scopeKey;
  lastWiredSig.current=wired.signature;
  const bankFromWired=(base:Record<string,Any[]>)=>{const next={...base};for(const [m,list]of Object.entries(wired.selectionsByMode??{}))if((list as Any[]).length)next[routeId+'|'+m]=list as Any[];return next;};
  value(window.canvasAPI.apiUiContext(target())).then(c=>{
   if(!live||ticket!==loadEpoch.current)return;
   setContext(c);
   if(form.state.inputDirty){
    if(!form.state.baseSelectionKey)form.patch({baseSelectionKey:key});
    else if(form.state.baseSelectionKey!==key){
     if(wiredChanged&&wired.recommendedMode&&modes.includes(wired.recommendedMode)){
      form.patch({providerModes:{...form.state.providerModes,[routeId]:wired.recommendedMode},providerBank:bankFromWired(form.state.providerBank),baseSelectionKey:key});
      setResultNotice('已自动同步画布连线素材，请点击「应用任务设置」生效。');
     }else setError('BP_UI_CONFIGURATION_CHANGED');
    }else if(!form.state.providerModes[routeId]&&wired.recommendedMode&&modes.includes(wired.recommendedMode)){
     form.patch({providerModes:{...form.state.providerModes,[routeId]:wired.recommendedMode},providerBank:bankFromWired(form.state.providerBank),baseSelectionKey:key});
    }
   }else{
    const v=n.payload.providerInputSelection;
    if(wiredChanged&&wired.recommendedMode&&modes.includes(wired.recommendedMode)){
     form.patch({providerModes:{...form.state.providerModes,[routeId]:wired.recommendedMode},providerBank:bankFromWired(form.state.providerBank),providerParams:{...form.state.providerParams,[routeId+'|'+wired.recommendedMode]:v?.parameters??form.state.providerParams[routeId+'|'+wired.recommendedMode]??{}},baseSelectionKey:key,inputDirty:true});
     setResultNotice('已自动同步画布连线素材，请点击「应用任务设置」生效。');
    }else if(v&&n.payload.taskModel?.routingId===routeId){
     form.patch({providerModes:{...form.state.providerModes,[routeId]:v.mode},providerBank:{...bankFromWired(form.state.providerBank),[routeId+'|'+v.mode]:v.selections},providerParams:{...form.state.providerParams,[routeId+'|'+v.mode]:v.parameters},providerDimensions:{...form.state.providerDimensions,[routeId+'|'+v.mode]:undefined},baseSelectionKey:key});
    }else if(wired.recommendedMode&&modes.includes(wired.recommendedMode)){
     form.patch({providerModes:{...form.state.providerModes,[routeId]:wired.recommendedMode},providerBank:bankFromWired(form.state.providerBank),baseSelectionKey:key,inputDirty:true});
    }else form.patch({baseSelectionKey:key});
   }
  }).catch(e=>{if(live)setError(e.code??'UI_CONTEXT');});
  return()=>{live=false;};
 },[g.revision,g.projectId,g.graphId,nodeId,routeId,form.state.resetRevision,wired.signature]);
 useEffect(()=>{onDraft?.(nodeId,form.state.inputDirty);},[nodeId,form.state.inputDirty]);
 useEffect(()=>{epoch.current++;setPreview(null);},[routeId,form.state.providerModes,form.state.providerBank,form.state.providerParams,form.state.providerDimensions,g.revision]);
 const update=(patch:Any)=>{epoch.current++;setPreview(null);setError('');form.patch({...patch,inputDirty:true});};
 const act=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');try{await fn();}catch(e:any){setError(e.code??'TASK_SETTINGS_INVALID');setPreview(null);}finally{setBusy(false);}};
 const selection=()=>({version:1,mode,selections:(mode.startsWith('TEXT_')?[]:selected).map((r:Any,i:number)=>({assetNodeId:r.assetNodeId,mediaVersionId:r.mediaVersionId,contentSha256:r.contentSha256,role:r.role,sequenceIndex:i})),parameters:parts.overrides,defaults:parts.defaults});
 const apply=async()=>{if(form.state.baseSelectionKey&&form.state.baseSelectionKey!==key)throw {code:'BP_UI_CONFIGURATION_CHANGED'};const v=selection();if(dimensionMode==='custom'&&(!Number.isFinite(parameters.width)||!Number.isFinite(parameters.height)))throw {code:'BFL_SIZE_PAIR'};validateProviderSelection(v);const binding=modelChoice(snapshot.config,routeId)?.binding;if(!binding)throw {code:'CONFIG_REFERENCE_MISSING'};await onApply({type:'transaction.batch',operations:[{type:'task.model.set',nodeId,model:binding},{type:'provider.selection.set',nodeId,selection:v}]});form.patch({inputDirty:false,baseSelectionKey:taskSettingsKey({payload:{...n.payload,taskModel:binding,providerInputSelection:v}})});onDraft?.(nodeId,false);setResultNotice('');};
 if(!modes.length)return <p role="status">{ui('此模型尚无可提交的已核实能力。请检查模型连接；原任务和结果保留。')}</p>;
 const materials=(context?.byteplusMaterials??[]).filter((m:Any)=>m.reference?.mediaKind==='image');
 const completedResults=[...(context?.geminiTasks??[]),...(context?.openaiTasks??[]),...(context?.wanTasks??[]),...(context?.xaiTasks??[]),...(context?.klingTasks??[]),...(context?.minimaxTasks??[]),...(context?.bflTasks??[]),...(context?.runwayTasks??[])].filter((t:Any)=>t?.status==='COMPLETED'&&t?.result?.verified&&t?.operationId);
 const onCanvasShas=new Set(Object.values(g.mediaVersions??{}).map((m:any)=>m?.sha256).filter(Boolean));
 const choose=(id:string,role:string)=>{const r=materials.find((m:Any)=>m.reference.assetNodeId===id)?.reference;if(!r)return;const pick={assetNodeId:r.assetNodeId,mediaVersionId:r.mediaVersionId,contentSha256:r.contentSha256,role};update({providerBank:{...form.state.providerBank,[paramKey]:['FIRST_FRAME','FIRST_LAST_FRAME'].includes(mode)?[...selected.filter((p:Any)=>p.role!==role),pick]:[...selected,pick]}});};
 const changeMode=(nextMode:string)=>{const nextKey=routeId+'|'+nextMode,existing=form.state.providerBank[nextKey]??[],fromWired=(wired.selectionsByMode as Any)?.[nextMode]??[];update({providerModes:{...form.state.providerModes,[routeId]:nextMode},...(!nextMode.startsWith('TEXT_')&&!existing.length&&fromWired.length?{providerBank:{...form.state.providerBank,[nextKey]:fromWired}}:{})});};
 const syncFromWired=()=>{const targetMode=wired.recommendedMode&&modes.includes(wired.recommendedMode)?wired.recommendedMode:mode;const nextBank={...form.state.providerBank};for(const [m,list]of Object.entries(wired.selectionsByMode??{}))if((list as Any[]).length)nextBank[routeId+'|'+m]=list as Any[];update({providerModes:{...form.state.providerModes,[routeId]:targetMode},providerBank:nextBank});setResultNotice('已同步画布连线素材，请点击「应用任务设置」生效。');};
 const wiredMismatchWarning=wired.hasWiredImages&&mode.startsWith('TEXT_');
 const commonParams=Object.entries(cap?.parameters??{}).filter(([k])=>!['n','outputCount','output_count'].includes(k)).filter(([k])=>(!dimensionChoice||dimensionMode==='custom'?!dimensionChoice||!['resolution','aspect_ratio'].includes(k):!['width','height'].includes(k))&&['duration','resolution','ratio','aspect_ratio','size','generate_audio','audio','width','height'].includes(k));
 const advancedParams=Object.entries(cap?.parameters??{}).filter(([k])=>!['n','outputCount','output_count'].includes(k)).filter(([k])=>(!dimensionChoice||dimensionMode==='custom'?!dimensionChoice||!['resolution','aspect_ratio'].includes(k):!['width','height'].includes(k))&&!['duration','resolution','ratio','aspect_ratio','size','generate_audio','audio','width','height'].includes(k));
 return <div className={'provider-task-panel'+(dock?' is-dock':'')}>
 <div className="provider-controls-bar">
  <label className="field compact-mode-field"><span>{ui('生成模式')}</span><select aria-label={ui('任务生成模式')} value={mode} disabled={locked} onChange={e=>changeMode(e.target.value)}>{modes.map(m=><option key={m} value={m}>{ui(names[m])}</option>)}</select></label>
  {dimensionChoice&&<label className="field"><span>{ui('图片尺寸方式')}</span><select aria-label={ui('图片尺寸方式')} disabled={locked} value={dimensionMode} onChange={e=>update({providerDimensions:{...form.state.providerDimensions,[paramKey]:e.target.value}})}><option value="preset">{ui('比例与尺寸预设')}</option><option value="custom">{ui('自定义宽高')}</option></select></label>}
  {commonParams.map(([k,r])=>field(k,r as Any))}
 </div>
 {wiredMismatchWarning&&<div role="alert" className="wired-mismatch-warning">
  <span>{ui('画布已连接参考图，但当前为「纯文字生成」模式，提交时不会发送已连线图片。')}</span>
  {wired.recommendedMode&&modes.includes(wired.recommendedMode)&&<button type="button" disabled={locked} onClick={syncFromWired}>{ui('切换为')}「{ui(names[wired.recommendedMode])}」</button>}
 </div>}
 {!mode.startsWith('TEXT_')&&<fieldset className="provider-ref-box" disabled={locked}>
  <legend>{ui('参考素材')}{wired.hasWiredImages&&<button type="button" className="link-btn" disabled={locked} onClick={syncFromWired}>{ui('从画布连线同步')}</button>}</legend>
  <div className="provider-ref-inline">
   <div className="provider-ref-pickers">{(mode==='FIRST_LAST_FRAME'?['FIRST_FRAME','LAST_FRAME']:mode==='FIRST_FRAME'?['FIRST_FRAME']:['REFERENCE']).map(role=><label className="field inline-picker" key={role}><span>{ui(roleLabels[role]??role)}</span><select aria-label={ui('选择参考素材')+' '+ui(roleLabels[role]??role)} value={['FIRST_FRAME','FIRST_LAST_FRAME'].includes(mode)?selected.find((r:Any)=>r.role===role)?.assetNodeId??'':''} onChange={e=>choose(e.target.value,role)}><option value="">{ui('选择图片…')}</option>{materials.filter((m:Any)=>['FIRST_FRAME','FIRST_LAST_FRAME'].includes(mode)||!selected.some((r:Any)=>r.assetNodeId===m.reference.assetNodeId)).map((m:Any)=><option key={m.reference.assetNodeId} value={m.reference.assetNodeId}>{m.label}{wiredIds.has(m.reference.assetNodeId)?' · '+ui('已连线'):''}</option>)}</select></label>)}</div>
   {selected.length>0&&<ol className="provider-ref-chips">{selected.map((r:Any,i:number)=><li key={`${r.assetNodeId}:${r.role}:${i}`}><span>{materials.find((m:Any)=>m.reference.assetNodeId===r.assetNodeId)?.label??ui('来源失效')}</span><small>{ui(roleLabels[r.role]??r.role)}{wiredIds.has(r.assetNodeId)?' · '+ui('已连线'):''}</small><button type="button" onClick={()=>update({providerBank:{...form.state.providerBank,[paramKey]:selected.filter((_:Any,j:number)=>j!==i)}})}>×</button></li>)}</ol>}
  </div>
 </fieldset>}
 {error&&<div role="alert" className="warning">{uiFeedback(React,error,true)}</div>}
 {resultNotice&&<p role="status" className="provider-notice">{ui(resultNotice)}</p>}
 {preview&&<section className="task-review-box" aria-label={ui('生成确认摘要')}><TaskRequestReview snapshot={snapshot} route={routeId} summary={preview.summary} materials={materials}/><p>{ui(preview.summary.protocol==='SD_WEBUI_LOCAL'?'请核对本机连接、模型及提示词。':'提交前请核对实际接收方、模型、素材及费用风险。')}</p><div className="task-review-actions"><button type="button" className="primary" disabled={locked} onClick={()=>act(async()=>{const p=preview;setPreview(null);const result=await value(window.canvasAPI.apiUiSubmit({target:target(),previewId:p.previewId}));if(result?.canvasImported)window.dispatchEvent(new Event('c5-state-changed'));if(p.summary.protocol==='SD_WEBUI_LOCAL')setResultNotice(result?.status==='COMPLETED'?(result.canvasImported?'本地图片已加入画布，请保存项目。':'本地图片已保存到任务记录，未加入画布。'):result?.diagnostic??'');else setResultNotice(result?.status==='COMPLETED'?(result.canvasImported?'生成结果已加入画布，请手动保存项目。':result.canvasAlreadyImported?'该生成结果已在画布中。':'结果已保存到任务记录；可在下方或模型设置中导入画布。'):result?.diagnostic??'');})}>{ui('继续确认')}</button><button type="button" disabled={locked} onClick={()=>setPreview(null)}>{ui('取消')}</button></div></section>}
 <div className="task-actions-row">
  <div className="task-secondary-toggles">
   {advancedParams.length>0&&<details className="task-advanced compact-details"><summary>{ui('高级设置')}</summary><div className="task-common-params">{advancedParams.map(([k,r])=>field(k,r as Any))}</div>{uiDetails(React,{capability:cap?.knowledge,sources:cap?.sources,revision:cap?.revision})}</details>}
   {completedResults.length>0&&<details className="task-advanced compact-details"><summary>{ui('已完成的生成结果')} ({completedResults.length})</summary><ul>{completedResults.map((t:Any)=>{const inCanvas=onCanvasShas.has(t.result.sha256);return <li key={t.operationId}><span>{t.snapshot?.modelName??t.snapshot?.protocol} · {t.result.mime.startsWith('video/')?ui('视频'):ui('图片')}</span>{' '}{inCanvas?<small>{ui('已在画布中')}</small>:(window.canvasAPI as Any).apiUiImportResult&&<button type="button" disabled={locked||form.state.inputDirty} onClick={()=>act(async()=>{const res=await value((window.canvasAPI as Any).apiUiImportResult({target:target(),operationId:t.operationId}));if(res?.imported)window.dispatchEvent(new Event('c5-state-changed'));setResultNotice(res?.imported?'生成结果已加入画布，请手动保存项目。':res?.alreadyOnCanvas?'该生成结果已在画布中。':'结果未加入画布。');})}>{ui('导入到画布')}</button>}</li>;})}</ul></details>}
  </div>
  <div className="task-cta-group">
   <div className="task-apply">{form.state.inputDirty&&<button type="button" disabled={locked} onClick={()=>discardTaskFields([(n.kind==='generate.video'?'video':'image')+'|'+g.projectId+'|'+g.graphId+'|'+nodeId])}>{ui('取消更改')}</button>}<button type="button" className={form.state.inputDirty?'apply-ready':''} disabled={locked||!form.state.inputDirty} onClick={()=>act(apply)}>{ui('应用任务设置')}</button></div>
   <button type="button" className="primary" disabled={locked||form.state.inputDirty} onClick={()=>act(async()=>{const ticket=epoch.current,picks=selection().selections.map((p:Any)=>{const current=materials.find((m:Any)=>m.reference.assetNodeId===p.assetNodeId)?.reference;if(!current||current.mediaVersionId!==p.mediaVersionId||current.contentSha256!==p.contentSha256)throw {code:'BP_MEDIA_VERSION_CHANGED'};const a=context!.assets.find((a:Any)=>a.assetNodeId===p.assetNodeId&&a.version===p.mediaVersionId&&a.sha256===p.contentSha256);if(!a)throw {code:'BP_MEDIA_VERSION_CHANGED'};return {assetId:a.assetId,role:p.role};}),p=await value(window.canvasAPI.apiUiPreview({target:target(),routingId:routeId,configRevision:snapshot.revision,mode,prompt:context!.prompt,selectedImages:picks,overrides:parts.overrides}));if(ticket!==epoch.current)return;if(!p.ok)throw {code:p.code};setPreview(p);})}>{ui('检查本次生成')}</button>
  </div>
 </div>
 </div>;
 function field(name:string,rule:Any){
  const val=parameters[name],set=(v:any)=>{const p={...form.state.providerParams[paramKey]};if(v===undefined)delete p[name];else p[name]=v;update({providerParams:{...form.state.providerParams,[paramKey]:p}});};
  const label=ui(({duration:'时长（秒）',resolution:'解析度',ratio:'比例',aspect_ratio:'比例',size:'图片尺寸',width:'宽度（像素）',height:'高度（像素）',steps:'步数',cfg_scale:'提示词引导强度',seed:'随机种子',generate_audio:'生成声音',audio:'生成声音'} as Any)[name]??name);
  if(rule.enum)return <label className="field" key={name}><span>{label}</span><select aria-label={label} disabled={locked} value={String(val??'')} onChange={e=>set(rule.enum.find((x:any)=>String(x)===e.target.value))}>{val!==undefined&&!rule.enum.some((x:any)=>String(x)===String(val))&&<option disabled value={String(val)}>{String(val)} · {ui('不支持，请重新选择')}</option>}{val===undefined&&<option value="">{ui('采用模型默认')}</option>}{rule.enum.map((v:any)=><option key={String(v)} value={String(v)}>{typeof v==='boolean'?ui(v?'开启':'关闭'):String(v)}</option>)}</select></label>;
  if(rule.type==='boolean'||typeof val==='boolean')return <label className="field" key={name}><span>{label}</span><select aria-label={label} disabled={locked} value={val===undefined?'':String(val)} onChange={e=>set(e.target.value===''?undefined:e.target.value==='true')}><option value="">{ui('采用模型默认')}</option><option value="true">{ui('开启')}</option><option value="false">{ui('关闭')}</option></select></label>;
  const isNum=typeof val==='number'||rule.type==='number'||rule.minimum!==undefined||rule.min!==undefined;
  const min=rule.minimum??rule.min,max=rule.maximum??rule.max,step=rule.step??1;
  if(isNum&&(name==='duration'||(min!==undefined&&max!==undefined&&max-min<=60))){
   const cur=typeof val==='number'&&Number.isFinite(val)?val:(typeof min==='number'?min:5);
   const clamp=(v:number)=>Math.min(max??v,Math.max(min??v,v));
   const presets=name==='duration'?[...new Set([5,8,10,12,15].filter(v=>(min===undefined||v>=min)&&(max===undefined||v<=max)))]:[];
   return <div className="field param-stepper-field" key={name}><span>{label}</span><div className="param-stepper" onMouseDown={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
    <button type="button" className="stepper-btn" aria-label={label+' -'} disabled={locked||(min!==undefined&&cur<=min)} onClick={()=>set(clamp(cur-step))}>−</button>
    <input aria-label={label} className="stepper-input" disabled={locked} type="text" inputMode="numeric" value={val??''} onChange={e=>{const s=e.target.value.trim();if(s===''){set(undefined);return;}const num=Number(s);if(Number.isFinite(num))set(num);}} onBlur={()=>{if(typeof val==='number'&&Number.isFinite(val))set(clamp(val));}}/>
    <button type="button" className="stepper-btn" aria-label={label+' +'} disabled={locked||(max!==undefined&&cur>=max)} onClick={()=>set(clamp(cur+step))}>+</button>
   </div>{presets.length>0&&<div className="param-presets">{presets.map(p=><button type="button" key={p} className={'preset-chip'+(val===p?' is-active':'')} disabled={locked} onClick={()=>set(p)}>{p}s</button>)}</div>}</div>;
  }
  return <label className="field" key={name}><span>{label}</span><input aria-label={label} disabled={locked} type={isNum?'number':'text'} value={val??''} min={min} max={max} step={rule.step} onMouseDown={e=>e.stopPropagation()} onChange={e=>set(e.target.value===''?undefined:isNum?Number(e.target.value):e.target.value)}/></label>;
 }
}
