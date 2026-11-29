'use strict';
// Local loopback HTTP CONNECT proxy support for official HTTPS provider routes.
// Only local loopback proxies (127.0.0.1 / localhost / ::1) are permitted;
// API credentials are never sent in CONNECT headers and travel only inside
// the end-to-end TLS 1.2+ tunnel verified against the target hostname.
const net=require('node:net'),tls=require('node:tls'),https=require('node:https'),{execFileSync}=require('node:child_process');
const CACHE_TTL_MS=5000;
let cached=null,cachedAt=0;

function parseProxySpec(raw){
 if(typeof raw!=='string')return null;
 let text=raw.trim();
 if(!text)return null;
 if(text.includes('=')){
  const parts=Object.fromEntries(text.split(';').map(s=>s.trim()).filter(Boolean).map(s=>{const i=s.indexOf('=');return i>0?[s.slice(0,i).trim().toLowerCase(),s.slice(i+1).trim()]:['',s];}));
  text=parts.https||parts.http||'';
  if(!text)return null;
 }
 if(!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(text))text='http://'+text;
 let u;try{u=new URL(text);}catch{return null;}
 if(u.protocol!=='http:'||u.username||u.password||u.pathname&&u.pathname!=='/'||u.search||u.hash)return null;
 const host=u.hostname.replace(/^\[|\]$/g,'').toLowerCase();
 if(!['127.0.0.1','localhost','::1'].includes(host))return null;
 const port=Number(u.port||80);
 if(!Number.isSafeInteger(port)||port<1||port>65535)return null;
 return {host:host==='localhost'?'127.0.0.1':host,port};
}

function readWindowsSystemProxy(){
 if(process.platform!=='win32')return null;
 try{
  const out=execFileSync('reg.exe',['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],{encoding:'utf8',timeout:1500,windowsHide:true});
  const enabled=/ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/i.exec(out);
  if(!enabled||parseInt(enabled[1],16)!==1)return null;
  const server=/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(out);
  if(!server)return null;
  const override=/ProxyOverride\s+REG_SZ\s+([^\r\n]+)/i.exec(out);
  const proxy=parseProxySpec(server[1]);
  return proxy?{...proxy,override:override?override[1].trim():''}:null;
 }catch{return null;}
}

function bypassed(hostname,override=''){
 const list=[process.env.NO_PROXY,process.env.no_proxy,override].filter(Boolean).join(',').split(/[;,]/).map(s=>s.trim().toLowerCase()).filter(Boolean);
 const h=hostname.toLowerCase();
 for(const rule of list){
  if(rule==='*')return true;
  if(rule==='<local>'&&!h.includes('.'))return true;
  const clean=rule.replace(/^\*\./,'.');
  if(clean.startsWith('.')?h.endsWith(clean)||h===clean.slice(1):h===clean)return true;
 }
 return false;
}

function resolveLocalProxy(targetHost,{env=process.env,now=Date.now,readSystem=readWindowsSystemProxy}={}){
 if(env.AICG_DISABLE_LOCAL_PROXY==='1')return null;
 if(typeof targetHost!=='string'||!targetHost||['127.0.0.1','localhost','::1'].includes(targetHost.toLowerCase()))return null;
 const envSpec=env.HTTPS_PROXY||env.https_proxy||env.ALL_PROXY||env.all_proxy||'';
 if(envSpec){
  const p=parseProxySpec(envSpec);
  return p&&!bypassed(targetHost,'')?p:null;
 }
 const t=now();
 if(!cached||t-cachedAt>CACHE_TTL_MS){cached={value:readSystem()};cachedAt=t;}
 const sys=cached.value;
 if(!sys||bypassed(targetHost,sys.override))return null;
 return {host:sys.host,port:sys.port};
}

function resetProxyCache(){cached=null;cachedAt=0;}

function createTunnelConnection(proxy,targetHost,targetPort,{timeoutMs=15000,signal}={}){
 return (_options,onConnect)=>{
  const authority=targetHost+':'+targetPort;
  const raw=net.connect({host:proxy.host,port:proxy.port});
  let settled=false,buf=Buffer.alloc(0);
  const cleanup=()=>{raw.removeAllListeners();clearTimeout(timer);signal?.removeEventListener('abort',onAbort);};
  const fail=(err)=>{if(settled)return;settled=true;cleanup();raw.destroy();onConnect(err);};
  const onAbort=()=>fail(Object.assign(new Error('PROXY_ABORTED'),{code:'PROXY_ABORTED'}));
  const timer=setTimeout(()=>fail(Object.assign(new Error('PROXY_CONNECT_TIMEOUT'),{code:'PROXY_CONNECT_TIMEOUT'})),Math.max(1000,Math.min(timeoutMs,30000)));
  if(signal?.aborted){onAbort();return;}
  signal?.addEventListener('abort',onAbort,{once:true});
  raw.on('error',err=>fail(err));
  raw.on('close',()=>fail(Object.assign(new Error('PROXY_CLOSED'),{code:'PROXY_CLOSED'})));
  raw.on('connect',()=>{
   raw.write('CONNECT '+authority+' HTTP/1.1\r\nHost: '+authority+'\r\nProxy-Connection: keep-alive\r\n\r\n');
  });
  raw.on('data',chunk=>{
   if(settled)return;
   buf=Buffer.concat([buf,chunk]);
   if(buf.length>16384){fail(Object.assign(new Error('PROXY_HEADER_LIMIT'),{code:'PROXY_HEADER_LIMIT'}));return;}
   const end=buf.indexOf('\r\n\r\n');
   if(end===-1)return;
   const head=buf.subarray(0,end).toString('latin1'),statusLine=head.split('\r\n')[0]||'';
   if(!/^HTTP\/1\.[01]\s+200(?:\s|$)/.test(statusLine)){fail(Object.assign(new Error('PROXY_CONNECT_REJECTED'),{code:'PROXY_CONNECT_REJECTED'}));return;}
   const leftover=buf.subarray(end+4);
   settled=true;cleanup();
   if(leftover.length)raw.unshift(leftover);
   const secure=tls.connect({socket:raw,servername:targetHost,rejectUnauthorized:true,minVersion:'TLSv1.2'});
   onConnect(null,secure);
  });
 };
}

class LocalProxyAgent extends https.Agent{
 constructor(fn){super({keepAlive:false,maxSockets:1});this._createTunnel=fn;}
 createConnection(options,onConnect){return this._createTunnel(options,onConnect);}
}

function proxyOptionsFor(urlString,{timeoutMs=15000,signal,env=process.env,readSystem=readWindowsSystemProxy}={}){
 let u;try{u=new URL(urlString);}catch{return {};}
 if(u.protocol!=='https:')return {};
 const port=Number(u.port||443);
 const proxy=resolveLocalProxy(u.hostname,{env,readSystem});
 if(!proxy)return {};
 return {agent:new LocalProxyAgent(createTunnelConnection(proxy,u.hostname,port,{timeoutMs,signal}))};
}

module.exports={parseProxySpec,resolveLocalProxy,createTunnelConnection,LocalProxyAgent,proxyOptionsFor,resetProxyCache};
