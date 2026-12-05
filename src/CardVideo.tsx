import {ui,useUiLocale} from '../shared/ui-locale.mjs';
import React,{useRef,useState,useEffect} from 'react';
export function CardVideo({src,name,onError}:{src:string;name:string;onError:()=>void}){useUiLocale(React);
 const ref=useRef<HTMLVideoElement>(null),[interactive,setInteractive]=useState(false),[playing,setPlaying]=useState(false),[hover,setHover]=useState(false),[fullscreen,setFullscreen]=useState(false);
 useEffect(()=>{setInteractive(false);setPlaying(false);setFullscreen(false);},[src]);
 useEffect(()=>{
  if(typeof document==='undefined')return;
  const sync=()=>setFullscreen(Boolean(ref.current&&document.fullscreenElement===ref.current));
  document.addEventListener('fullscreenchange',sync);
  return ()=>document.removeEventListener('fullscreenchange',sync);
 },[]);
 const preview=()=>{ref.current?.pause();setInteractive(false);setPlaying(false);};
 const play=()=>{setInteractive(true);ref.current?.play().catch(()=>{});};
 // While playing in-card and the pointer has left (outside fullscreen), hide native controls and the overlay button so the picture is unobstructed.
 const idle=interactive&&playing&&!hover&&!fullscreen;
 return <div className={'card-video'+(idle?' is-idle':'')} onMouseEnter={()=>setHover(true)} onMouseLeave={()=>setHover(false)}>
  <video ref={ref} className={interactive?'nodrag':''} controls={interactive&&!idle} controlsList="nodownload" data-canvas-preview={interactive?undefined:'true'} preload="metadata" src={src} aria-label={name} onError={onError} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={preview}/>
  <button className="video-preview-action" tabIndex={idle?-1:undefined} onKeyDown={e=>{if(['Enter',' '].includes(e.key))e.stopPropagation();}} aria-label={(name+(interactive ? " "+ui("返回預覽") : " "+ui("播放影片")))} title={interactive ? undefined : ui("在框內播放；預覽中央可右鍵操作")} onClick={e=>{e.stopPropagation();if(interactive)preview();else play();}}>{interactive ? ui("返回預覽") : ui("▶ 播放影片")}</button>
 </div>;
}
