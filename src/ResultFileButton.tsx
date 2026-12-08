import {ui,useUiLocale,uiError} from '../shared/ui-locale.mjs';
import React from 'react';
type Graph=Record<string,any>;
export function ResultFileButton({
 g,
 nodeId,
 resultId,
 mediaVersionId,
 action='reveal',
 label,
 title,
 ariaLabel,
 className,
 icon,
 iconOnly=false,
 onSuccess,
 onError
}:{
 g:Graph;
 nodeId:string;
 resultId:string;
 mediaVersionId:string;
 action?:'reveal'|'save-as';
 label?:string;
 title?:string;
 ariaLabel?:string;
 className?:string;
 icon?:React.ReactNode;
 iconOnly?:boolean;
 onSuccess?:(value:any)=>void;
 onError?:(message:string)=>void;
}){
 useUiLocale(React);
 const [error,setError]=React.useState(''),[busy,setBusy]=React.useState(false);
 const request={projectId:g.projectId,graphId:g.graphId,nodeId,resultId,mediaVersionId,expectedRevision:g.revision};
 const defaultLabel=action==='save-as'?ui('另存图片'):ui('開啟檔案位置');
 const buttonLabel=label??defaultLabel;
 const fallbackError=action==='save-as'?'无法另存此结果':'無法開啟此結果位置';
 return <>
  <button
   type="button"
   className={className}
   disabled={busy}
   title={title??buttonLabel}
   aria-label={ariaLabel??(iconOnly?buttonLabel:undefined)}
   data-result-file-action={action}
   data-project-id={g.projectId}
   data-graph-id={g.graphId}
   data-node-id={nodeId}
   data-result-id={resultId}
   data-media-version-id={mediaVersionId}
   data-expected-revision={g.revision}
   onClick={async()=>{
    setBusy(true);setError('');
    try{
     const api=(window as any).canvasAPI;
     const r=await (action==='save-as'?api.resultSaveAs(request):api.resultReveal(request));
     if(!r?.ok){
      const msg=r?.error?.message??fallbackError;
      if(onError)onError(msg);else setError(msg);
     }else if(action==='save-as'){
      if(r.value?.saved)onSuccess?.(r.value);
     }else{
      onSuccess?.(r.value);
     }
    }catch{
     if(onError)onError(fallbackError);else setError(fallbackError);
    }finally{setBusy(false);}
   }}
  >
   {icon}
   {!iconOnly&&<span>{buttonLabel}</span>}
  </button>
  {error&&!onError&&<div role="alert">{uiError(React,error)}</div>}
 </>;
}
