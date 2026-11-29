import React from 'react';
import {ui,uiDetails,useUiLocale} from '../shared/ui-locale.mjs';
import {modelChoice} from '../shared/task-settings.mjs';
type Any=Record<string,any>;
const modeLabels:Any={TEXT_TO_IMAGE:'文字生成图片',IMAGE_REFERENCE:'参考图生成图片',TEXT_TO_VIDEO:'文字生成视频',FIRST_FRAME:'首帧生成视频',FIRST_LAST_FRAME:'首尾帧生成视频',MULTI_REFERENCE:'多参考图生成视频',VIDEO_REFERENCE:'参考影片生成视频'};
export function TaskRequestReview({snapshot,route,summary,materials=[]}:Any){
 useUiLocale(React);
 const choice=modelChoice(snapshot.config,route);
 let recipient=ui('未确认');
 try{recipient=new URL(choice?.connection.baseUrl??'').origin;}catch{}
 const refs=summary.materials??summary.images??[];
 const modeText=summary.mode?ui(modeLabels[summary.mode]??summary.mode):null;
 const paramSummary=summary.parameters?[summary.parameters.aspect_ratio??summary.parameters.ratio,summary.parameters.duration?String(summary.parameters.duration)+'s':null,summary.parameters.resolution].filter(Boolean).join(' · '):'';
 return <div className="task-request-review">
  <dl>
   <dt>{ui('模型')}</dt><dd>{summary.modelName??summary.route?.canonicalModelId??choice?.model.displayName}</dd>
   {modeText&&<><dt>{ui('本次模式')}</dt><dd>{modeText}{paramSummary?' · '+paramSummary:''}</dd></>}
   <dt>{ui('接收方与连接')}</dt><dd>{choice?.connectionLabel} · {recipient}</dd>
   <dt>{ui('地域')}</dt><dd>{summary.route?.region??choice?.connection.region??ui('未确认')}</dd>
   <dt>{ui('本次素材')}</dt><dd>{refs.length?refs.map((r:Any,i:number)=><span key={i}>{i+1}. {materials.find((m:Any)=>(m.reference??m.imageReference)?.assetNodeId===r.assetNodeId)?.label??ui('固定素材')}{i<refs.length-1?' · ':''}</span>):ui('无素材，仅使用提示词')}</dd>
  </dl>
  <p className="task-cost-notice">{ui(summary.protocol==='SD_WEBUI_LOCAL'?'图片将在本机服务生成。下一步仍需本人核对并确认。':'本次请求可能产生费用，以该账户实际计费为准。下一步仍需本人核对并确认，才会发送。')}</p>
  {uiDetails(React,summary,'技术详情')}
 </div>;
}
