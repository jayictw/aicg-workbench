import React,{useState} from 'react';
import {Film,Image as ImageIcon,ChevronDown,ChevronUp,X,Link2} from 'lucide-react';
import {ui,useUiLocale} from '../shared/ui-locale.mjs';
import {providerSelectionFromGraph} from '../shared/task-settings.mjs';
import {TaskSettings} from './TaskSettings';
import './task-composer-dock.css';

type Any=Record<string,any>;

export function TaskComposerDock({g,node,disabled=false,onApply,onDraft,openPrompt,onClose,hasDraft=false}:Any){
 useUiLocale(React);
 const [collapsed,setCollapsed]=useState(false);
 if(!node||!node.kind?.startsWith('generate.'))return null;
 const isVideo=node.kind==='generate.video';
 const wired=providerSelectionFromGraph(g,node.id,null);
 const wiredCount=wired.wiredAssetIds?.length??0;
 return <aside
  className={'task-composer-dock'+(collapsed?' is-collapsed':'')+(hasDraft?' has-draft':'')}
  aria-label={ui('底部任务创作栏')}
  data-task-composer-dock={node.id}
  onMouseDown={e=>e.stopPropagation()}
  onPointerDown={e=>e.stopPropagation()}
  onWheel={e=>e.stopPropagation()}
  onKeyDown={e=>e.stopPropagation()}
 >
  <header className="composer-dock-head">
   <div className="composer-dock-title">
    <span className="composer-dock-badge">{isVideo?<Film size={14}/>:<ImageIcon size={14}/>}{node.humanCode}</span>
    <strong>{node.label}</strong>
    <small className="composer-kind-pill">{ui(isVideo?'视频创作':'图片创作')}</small>
    {wiredCount>0&&<small className="composer-wired-pill"><Link2 size={12}/>{ui('已连线')} {wiredCount} {ui('张图')}</small>}
    {hasDraft&&<small className="composer-draft-pill">{ui('有未应用的设置')}</small>}
   </div>
   <div className="composer-dock-controls">
    <button type="button" className="dock-icon-btn" aria-label={collapsed?ui('展开创作栏'):ui('收起创作栏')} onClick={()=>setCollapsed(c=>!c)}>
     {collapsed?<><ChevronUp size={15}/><span>{ui('展开参数')}</span></>:<><ChevronDown size={15}/><span>{ui('收起')}</span></>}
    </button>
    <button type="button" className="dock-icon-btn" aria-label={ui('关闭创作栏')} onClick={onClose}><X size={15}/></button>
   </div>
  </header>
  {!collapsed&&<div className="composer-dock-body">
   <TaskSettings
    dock
    g={g}
    nodeId={node.id}
    disabled={disabled}
    onApply={onApply}
    onDraft={onDraft}
    openPrompt={()=>openPrompt(node.id)}
   />
  </div>}
 </aside>;
}
