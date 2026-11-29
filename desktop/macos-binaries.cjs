'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');

const cpu={arm64:0x0100000c,x64:0x01000007};
const fail=code=>{throw Object.assign(new Error(code),{code});};

function machoSupports(bytes,arch){
 const want=cpu[arch];
 if(!Number.isInteger(want)||!Buffer.isBuffer(bytes)||bytes.length<32)return false;
 const thin=(at,size)=>{
  if(size<32||bytes.readUInt32LE(at)!==0xfeedfacf||bytes.readUInt32LE(at+4)!==want||bytes.readUInt32LE(at+12)!==2)return false;
  const commands=bytes.readUInt32LE(at+16),end=at+32+bytes.readUInt32LE(at+20);
  if(end>at+size)return false;
  let cursor=at+32,macos=false;
  for(let i=0;i<commands;i++){
   if(cursor+8>end)return false;
   const cmd=bytes.readUInt32LE(cursor),len=bytes.readUInt32LE(cursor+4);
   if(len<8||cursor+len>end)return false;
   if(cmd===0x32){
    if(len<24||bytes.readUInt32LE(cursor+8)!==1)return false; // LC_BUILD_VERSION, PLATFORM_MACOS
    macos=true;
   }else if(cmd===0x24){
    if(len!==16)return false; // LC_VERSION_MIN_MACOSX
    macos=true;
   }else if([0x25,0x2f,0x30].includes(cmd))return false;
   cursor+=len;
  }
  return macos&&cursor===end;
 };
 if(bytes.readUInt32LE(0)===0xfeedfacf)return thin(0,bytes.length);
 const magic=bytes.readUInt32BE(0);
 const entry=magic===0xcafebabe?20:magic===0xcafebabf?32:0;
 if(!entry)return false;
 const count=bytes.readUInt32BE(4),tableEnd=8+count*entry;
 if(!count||tableEnd>bytes.length)return false;
 for(let row=8;row<tableEnd;row+=entry){
  if(bytes.readUInt32BE(row)!==want)continue;
  const offset=entry===20?bytes.readUInt32BE(row+8):Number(bytes.readBigUInt64BE(row+8));
  const length=entry===20?bytes.readUInt32BE(row+12):Number(bytes.readBigUInt64BE(row+16));
  if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<tableEnd||length>bytes.length-offset)return false;
  return thin(offset,length);
 }
 return false;
}

function inspectExecutable(file,arch){
 if(typeof file!=='string'||!path.isAbsolute(file))fail('DEPENDENCY_PATH');
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||!st.size||st.size>512*1024*1024||fs.realpathSync.native(file)!==path.resolve(file))fail('DEPENDENCY_PATH');
 if(process.platform==='darwin')fs.accessSync(file,fs.constants.X_OK);
 const bytes=fs.readFileSync(file);
 if(!machoSupports(bytes,arch))fail('DEPENDENCY_ARCH');
 return {path:file,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
}
module.exports={inspectExecutable,machoSupports};
