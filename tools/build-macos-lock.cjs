'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const [arch,headers]=process.argv.slice(2);
if(process.platform!=='darwin'||!['arm64','x64'].includes(arch)||!path.isAbsolute(headers??'')||!fs.existsSync(path.join(headers,'node_api.h'))){
 console.error('Usage on macOS with Xcode tools: node tools/build-macos-lock.cjs arm64|x64 /absolute/path/to/Node/include/node');
 process.exitCode=1;
}else{
 const directory=path.resolve(__dirname,'../desktop'),output=path.join(directory,'macos-lock-'+arch+'.node'),temporary=output+'.building';
 if(fs.existsSync(output)||fs.existsSync(temporary))throw Error('Existing target artifact requires a fresh verified build directory');
 const result=spawnSync('/usr/bin/xcrun',['--sdk','macosx','clang','-arch',arch==='arm64'?'arm64':'x86_64','-bundle','-undefined','dynamic_lookup','-DNODE_GYP_MODULE_NAME=aicg_darwin_lock','-DNAPI_VERSION=8','-I',headers,path.join(directory,'macos-lock-native.c'),'-framework','Security','-framework','CoreFoundation','-o',temporary],{stdio:'inherit'});
 if(result.status!==0)process.exitCode=1;
 else fs.renameSync(temporary,output);
}
