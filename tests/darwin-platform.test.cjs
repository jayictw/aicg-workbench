'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {ShortcutPreferences}=require('../desktop/shortcut-preferences.cjs'),{CredentialVault}=require('../desktop/credential-vault.cjs');
const sandbox=()=>fs.mkdtempSync(path.join(process.cwd(),'mac-fixture-'));
test('macOS gives canvas commands Cmd bindings while leaving editing and system shortcuts alone',async()=>{
 const shortcuts=await import('../shared/shortcuts.mjs');
 const file=sandbox(),prefs=await new ShortcutPreferences(file,{platform:'darwin'}).init(),snapshot=prefs.read();
 assert.equal(snapshot.status,'ready');assert.equal(snapshot.bindings.undo,'Cmd+Z');assert.equal(snapshot.bindings.remove,'Backspace');
 const canvas={closest:q=>q==='[data-shortcut-scope="canvas"]'?{}:null},e={key:'z',code:'KeyZ',metaKey:true,target:canvas};
 const action=(event,ctx={})=>shortcuts.actionForEvent(event,snapshot.bindings,{...ctx,platform:'darwin'});
 assert.equal(shortcuts.chordFromEvent(e,'darwin'),'Cmd+Z');
 assert.equal(action(e),'undo');assert.equal(action({...e,shiftKey:true}),'redo');assert.equal(action({...e,metaKey:false,ctrlKey:true}),null);
 assert.equal(action({...e,key:'Backspace',code:'Backspace',metaKey:false}),'remove');
 assert.equal(action({...e,key:'q',code:'KeyQ'}),null);assert.equal(action(e,{blocked:true}),null);
 const field={closest:q=>q.includes('input,textarea')?{}:null};
 assert.equal(action({...e,target:field,composedPath:()=>[field,canvas]}),null);
 prefs.change({expectedRevision:0,expectedToken:snapshot.token,operation:{type:'set',actionId:'zoomIn',binding:'Cmd+K'}});
 assert.equal((await new ShortcutPreferences(file,{platform:'darwin'}).init()).read().bindings.zoomIn,'Cmd+K');
 assert.equal(shortcuts.defaults().remove,'Delete');
 assert.throws(()=>shortcuts.validateChord('Cmd+Z'),{code:'SHORTCUT_RESERVED'});
});
test('macOS accepts only available OS-backed async storage and never downgrades to a plaintext backend',async()=>{
 const connection={connectionId:'sample',providerId:'openai',kind:'ORIGINAL',baseUrl:'https://api.openai.com/v1',region:'UNKNOWN',authType:'BEARER',protocolId:'p1-01-O.I',protocolVersion:'v1'};
 const secret='SYNTHETIC-KEYCHAIN-TEST-1',dir=sandbox(),cipher=Buffer.from('synthetic opaque OS output');
 let envelope;
 const safeStorage={isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async s=>{envelope=s;return cipher;},decryptStringAsync:async b=>{assert.deepEqual(b,cipher);return {result:envelope,shouldReEncrypt:false};}};
 const first=new CredentialVault({directory:dir,safeStorage,platform:'darwin'});
 await first.set(connection,secret,true);first.close();
 const files=fs.readdirSync(dir);assert.equal(files.length,1);
 const saved=fs.readFileSync(path.join(dir,files[0]),'utf8');
 assert.ok(!saved.includes(secret));assert.equal(JSON.parse(saved).ciphertext,cipher.toString('base64'));
 const next=new CredentialVault({directory:dir,safeStorage,platform:'darwin'});
 assert.equal(await next.useOpenAi(connection,'image',key=>key===secret),true);next.close();
 for(const [platform,storage] of [['linux',safeStorage],['darwin',{...safeStorage,isAsyncEncryptionAvailable:async()=>false}]]){
  const unavailable=new CredentialVault({directory:sandbox(),safeStorage:storage,platform});
  await assert.rejects(unavailable.set(connection,secret,true),{code:'CREDENTIAL_ENCRYPTION_UNAVAILABLE'});
  assert.deepEqual(fs.readdirSync(unavailable.directory),[]);
 }
});
