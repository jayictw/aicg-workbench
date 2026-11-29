'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { assembleLocalBundle, inspectBundle } = require('./macos-app-layout.cjs');
const { openClient } = require('../tests/fixtures/darwin-stdio-client.cjs');

async function verifyArchive(archive, arch, expected) {
  assert.ok(['arm64','x64'].includes(arch), 'unsupported architecture');
  const name = path.basename(archive);
  assert.match(name, new RegExp('^AICG-Workbench-[0-9]+\\.[0-9]+\\.[0-9]+-macOS-'+arch+'(?:-user-native)?-unsigned-test\\.zip$'));
  assert.match(expected ?? '', /^[a-f0-9]{64}$/, 'provide the approved archive SHA-256');
  assert.ok(fs.lstatSync(archive).isFile(), 'expected a regular archive file');
  const hash = createHash('sha256');
  for await (const data of fs.createReadStream(archive)) hash.update(data);
  assert.equal(hash.digest('hex'), expected, 'archive SHA-256 mismatch');
  return name.slice(0,-4);
}

const normalQuitSource = `
#import <AppKit/AppKit.h>
#include <stdlib.h>
int main(int argc, const char **argv) {
  @autoreleasepool {
    if (argc != 3) return 64;
    pid_t pid = (pid_t)strtol(argv[1], NULL, 10);
    if (pid <= 0) return 64;
    NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    NSString *bundle = [[NSString stringWithUTF8String:argv[2]] stringByResolvingSymlinksInPath];
    if (!app || ![app.bundleURL.URLByResolvingSymlinksInPath.path isEqualToString:bundle]) return 65;
    return [app terminate] ? 0 : 66;
  }
}
`;

function checkPackage(folder) {
  const args=[path.join(__dirname,'package-macos-test.cjs'),'check',process.arch,folder];
  if(folder.endsWith('-user-native-unsigned-test'))args.push('--user-native');
  execFileSync(process.execPath,args,
    {stdio:'inherit',timeout:60000});
}

async function main() {
  assert.equal(process.platform,'darwin');
  const [mode, archiveArgument, expectedSha] = process.argv.slice(2);
  const packaged = mode === '--packaged';
  assert.equal(process.argv.length,packaged ? 5 : 3,
    'Usage: smoke-macos-first-run.cjs <Electron.app> | --packaged <approved.zip> <sha256>');
  const root = path.join(fs.realpathSync(os.userInfo().homedir),'Library','Application Support','AICG Workbench');
  assert.equal(fs.existsSync(root),false,'refusing to operate on an existing user profile');
  let plan, install, folder, normalQuit;
  if (packaged) {
    const archive = path.resolve(archiveArgument);
    const name = await verifyArchive(archive,process.arch,expectedSha);
    const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'aicg-archive-smoke-'));
    const applications = path.join(scratch,'Applications');
    execFileSync('/usr/bin/ditto',['-x','-k',archive,applications],{stdio:'inherit',timeout:60000});
    folder = path.join(applications,name);
    checkPackage(folder);
    install = path.join(folder,'AICG Workbench.app');
    plan = inspectBundle(install,process.arch);
    normalQuit = path.join(scratch,'quit-test-app');
    execFileSync('/usr/bin/xcrun',['--sdk','macosx','clang','-x','objective-c','-fobjc-arc',
      '-framework','AppKit','-o',normalQuit,'-'],{input:normalQuitSource,stdio:['pipe','inherit','inherit'],timeout:60000});
    console.info('AICG_PACKAGED_SOURCE_PASS',process.arch,expectedSha);
  } else {
    const input = mode;
    install = path.join(path.dirname(input),'Applications','AICG Workbench.app');
    fs.mkdirSync(path.dirname(install));
    fs.renameSync(input,install);
    plan = assembleLocalBundle(install,process.arch);
  }
  const marker = path.join(root,'.aicg-deployment-data.json'), active = path.join(root,'agent-runtime','app-active.json');
  assert.equal(fs.existsSync(root),false,'packaging created user data');
  assert.equal(require(path.join(plan.appDirectory,'package.json')).main,'desktop/c6-main.cjs');
  if (!packaged) {
    // The original assembly smoke checks a read-only test payload.
    for (const file of fs.readdirSync(plan.appDirectory,{recursive:true}).reverse()) {
      const target=path.join(plan.appDirectory,file), st=fs.lstatSync(target);
      assert.equal(st.isSymbolicLink(),false);
      fs.chmodSync(target,st.mode&~0o222);
    }
    fs.chmodSync(plan.appDirectory,0o500);
  }
  const env = {};
  for (const k of ['HOME','TMPDIR','PATH','LANG','LC_ALL']) if(process.env[k])env[k]=process.env[k];

  let owner;
  for (const phase of ['first','reopen']) {
    const child = spawn(plan.electron.path,['--c6-hidden'],
      {env,cwd:packaged ? path.dirname(install) : undefined,stdio:['ignore','pipe','inherit']});
    const exited = new Promise((resolve,reject)=>{
      child.once('exit',(code,signal)=>resolve({code,signal}));child.once('error',reject);
    });
    let raw = '';
    try {
      await new Promise((resolve,reject)=>{
        const limit=setTimeout(()=>reject(Error('normal C6 bootstrap did not become ready')),40000);
        exited.then(result=>{clearTimeout(limit);reject(Error('normal C6 exited early '+JSON.stringify(result)));},reject);
        child.stdout.on('data',chunk=>{
          raw+=chunk.toString('utf8');
          if(raw.includes('AICG_BOOT ready')){clearTimeout(limit);resolve();}
        });
      });
      const current = JSON.parse(fs.readFileSync(marker,'utf8'));
      if(owner)assert.deepEqual(current,owner);
      else owner=current;
      assert.equal(owner.programRoot,plan.appDirectory);
      assert.equal(JSON.parse(fs.readFileSync(active,'utf8')).hostInstance.pid,child.pid);
      assert.ok(fs.existsSync(path.join(root,'library.json')));
      assert.equal(fs.existsSync(path.join(root,'personal','mcp-clients.json')),false,'implicit Agent grant');
      assert.equal(fs.existsSync(path.join(plan.appDirectory,'runtime')),false,'runtime written into app payload');
      console.info('AICG_PRODUCT_FIRST_RUN_PASS',process.arch,phase);
      if(phase==='first'){
        const { configuration } = require(path.join(plan.appDirectory,'desktop/mcp/connection-policy.cjs'));
        const { binding } = require(path.join(plan.appDirectory,'desktop/mcp/client-policy.cjs'));
        const cfg=configuration(plan.appDirectory,{id:'connection-11111111-1111-4111-8111-111111111111',
          name:'Unregistered synthetic Agent',revision:1,runtime:'capability',permission:'read',
          scope:{...binding(plan.appDirectory),workspace:true,projectIds:[]},allowLaunch:false,expiresAt:null,revoked:false}).mcpServers.aicg;
        assert.equal(cfg.command,plan.electron.path);
        const client=await openClient(cfg,env);
        try{
          assert.ok((await client.rpc('tools/list',{})).tools.some(row=>row.name==='aicg_workbench_status'));
          // No native approval, registration or Keychain value is created in this test.
          const status=await client.call('aicg_workbench_status',{});
          assert.equal(status.isError,true);
          assert.equal(status.content[0].text,'MCP_CLIENT_NOT_REGISTERED');
          console.info('AICG_PRODUCT_AGENT_EXPORT_PASS',process.arch);
        }finally{await client.close();}
      }
      if (packaged) {
        assert.equal(child.exitCode,null,'app exited before normal quit');
        assert.equal(child.signalCode,null,'app was signaled before normal quit');
        execFileSync(normalQuit,[String(child.pid),install],{stdio:'inherit',timeout:10000});
        const status = await Promise.race([exited,sleep(15000,null,{ref:false}).then(() => {
          throw Error('AppKit normal quit did not complete in 15 seconds');
        })]);
        assert.deepEqual(status,{code:0,signal:null});
        assert.equal(fs.existsSync(active),false,'normal quit left an active workbench marker');
        console.info('AICG_PACKAGED_PROFILE_PASS',process.arch,phase,'normal-quit',expectedSha);
      }
    } finally {
      process.stdout.write(raw);
      // The runner owns this exact child, with no opened user data or edits.
      if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');
      await exited;
    }
  }
  if (packaged) {
    checkPackage(folder);
    console.info('AICG_PACKAGED_REOPEN_PASS',process.arch,expectedSha);
  }
}
if (require.main === module) main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports = { verifyArchive };
