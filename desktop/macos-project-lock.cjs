'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {boundary}=require('./unified-repository.cjs');
const {hash,error}=require('./media.cjs');

function nativeTryLock(fd){
 const addon=path.join(__dirname,'macos-lock-'+process.arch+'.node');
 if(!fs.existsSync(addon))throw error('MACOS_NATIVE_LOCK_MISSING','The native project guard must be built for this architecture');
 const {tryLock}=require(addon);
 return tryLock(fd);
}

class DarwinProjectLock{
 constructor(root,kind,{tryLock=nativeTryLock}={}){
  this.root=boundary(root);
  this.file=path.join(this.root,kind==='session'?'c5-session.lock':'video-worker.lock');
  this.guard=this.file+'.advisory.lock';
  this.kind=kind;
  this.tryLock=tryLock;
  this.busyCode=kind==='session'?'PROJECT_BUSY':'VIDEO_WORKER_LOCKED';
  this.held=false;
 }
 #read(){
  const st=fs.lstatSync(this.file);
  if(!st.isFile()||st.nlink!==1||st.size>8192)throw error('DARWIN_LOCK_INVALID','Unrecognized project lock was preserved');
  const bytes=fs.readFileSync(this.file);
  let value;
  try{value=JSON.parse(bytes);}
  catch{throw error('DARWIN_LOCK_INVALID','Unrecognized project lock was preserved');}
  if(value?.format!=='aicg-darwin-advisory/1'||value.root!==this.root||value.kind!==this.kind||typeof value.instance!=='string'||!Number.isSafeInteger(value.guardInode)||!Number.isSafeInteger(value.guardDevice))throw error('DARWIN_LOCK_INVALID','Unrecognized project lock was preserved');
  return {value,digest:hash(bytes)};
 }
 #open(create=false){
  boundary(this.guard);
  const flags=fs.constants.O_RDWR|(fs.constants.O_NOFOLLOW??0)|(create?fs.constants.O_CREAT:0);
  const fd=fs.openSync(this.guard,flags,0o600);
  try{
   const st=fs.fstatSync(fd),file=fs.lstatSync(this.guard);
   if(!st.isFile()||st.nlink!==1||st.ino!==file.ino||st.dev!==file.dev)throw error('DARWIN_LOCK_INVALID','Project lock guard identity changed');
   return {fd,guardInode:st.ino,guardDevice:st.dev};
  }catch(e){fs.closeSync(fd);throw e;}
 }
 #check(record,guard){
  if(record.value.guardInode!==guard.guardInode||record.value.guardDevice!==guard.guardDevice)throw error('DARWIN_LOCK_INVALID','Original guard does not match the saved lock');
 }
 #claim({fd,guardInode,guardDevice},replace){
  const temp=this.file+'-'+crypto.randomUUID()+'.tmp';
  const bytes=JSON.stringify({format:'aicg-darwin-advisory/1',root:this.root,kind:this.kind,instance:crypto.randomUUID(),guardInode,guardDevice,pid:process.pid});
  const out=fs.openSync(temp,'wx',0o600);
  try{
   try{fs.writeFileSync(out,bytes);fs.fsyncSync(out);}
   finally{fs.closeSync(out);}
   if(replace)fs.renameSync(temp,this.file);
   else{fs.linkSync(temp,this.file);fs.unlinkSync(temp);}
  }catch(e){fs.rmSync(temp,{force:true});throw e;}
  this.fd=fd;this.held=true;this.digest=hash(bytes);
 }
 status(){
  if(this.held)return {locked:true,digest:this.digest,ownerState:'owned-by-current-process',recoverable:false,permissionRestored:false};
  if(!fs.existsSync(this.file))return {locked:false,recoverable:false};
  const record=this.#read(),g=this.#open();
  try{
   this.#check(record,g);
   const available=this.tryLock(g.fd)===true;
   return {locked:true,digest:record.digest,ownerState:available?'previous-lock-released':'active-lock',recoverable:available,permissionRestored:false};
  }finally{fs.closeSync(g.fd);}
 }
 acquire(){
  if(this.held)throw error(this.busyCode,'Project lock already held');
  const g=this.#open(!fs.existsSync(this.file));
  try{
   if(this.tryLock(g.fd)!==true)throw error(this.busyCode,'Project lock held by another instance');
   const previous=fs.existsSync(this.file)?this.#read():null;
   if(previous){
    this.#check(previous,g);
    if(this.kind==='video')throw error(this.busyCode,'Review the original video lock before recovery');
   }
   this.#claim(g,!!previous);
   return {acquired:true,recovered:!!previous};
  }catch(e){fs.closeSync(g.fd);throw e;}
 }
 recover(expectedDigest){
  if(this.held)throw error(this.busyCode,'Project lock already held');
  if(!/^[a-f0-9]{64}$/.test(expectedDigest))throw error('DARWIN_LOCK_CHANGED','Lock digest is invalid');
  const g=this.#open();
  try{
   if(this.tryLock(g.fd)!==true)throw error(this.busyCode,'Project lock held by another instance');
   const previous=this.#read();
   this.#check(previous,g);
   if(previous.digest!==expectedDigest)throw error('DARWIN_LOCK_CHANGED','Lock digest changed');
   this.#claim(g,true);
   return {recovered:true,executionPermissionRestored:false,automaticPost:false,originalRecordsPreserved:true};
  }catch(e){fs.closeSync(g.fd);throw e;}
 }
 release(){
  if(!this.held)return;
  if(this.#read().digest!==this.digest)throw error('DARWIN_LOCK_CHANGED','Different lock record was preserved');
  fs.unlinkSync(this.file);
  fs.closeSync(this.fd);this.held=false;
 }
}
module.exports={DarwinProjectLock};
