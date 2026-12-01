'use strict';

// Build-only entry for reviewed, clean macOS checkouts and pinned runtimes.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { assembleLocalBundle, inspectBundle, legacyDistributionFiles } = require('./macos-app-layout.cjs');
const { macosInstallMode } = require('../desktop/deployment-profile.cjs');
const source = path.resolve(__dirname, '..');
const appName = 'AICG Workbench';
const electronVersion = '45.0.0';
const electronSha = Object.freeze({
  arm64: '896c3a50b148e89a158dca08a6996a022ddf39b23aac871e107f5b4087f8caa9',
  x64: '7877c282e74a52f8d87949536a25735cf9982de1265b544c9cd258dd14eff4de'
});
const bundles = ['desktop','shared','workbench-source','studio-domain','workbench-domain','skills','tools/connect-native-codex.cjs'];
const manifest = 'PACKAGING-RECEIPT.json';

function fail(message) { throw Error(message); }
function required(condition, message) { if (!condition) fail(message); }
function json(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function digest(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const h = createHash('sha256'), buffer = Buffer.alloc(1024 * 1024);
    for (let count; (count = fs.readSync(fd, buffer, 0, buffer.length, null));)
      h.update(buffer.subarray(0, count));
    return h.digest('hex');
  } finally { fs.closeSync(fd); }
}
function output(command, args) {
  return execFileSync(command, args, { cwd:source, encoding:'utf8' }).trim();
}
function run(command, args) {
  execFileSync(command, args, { cwd:source, stdio:'inherit' });
}
function hashes(root, relative = '', pins = {}) {
  for (const name of fs.readdirSync(path.join(root, relative)).sort()) {
    const rel = relative ? relative + '/' + name : name;
    const stat = fs.lstatSync(path.join(root, rel));
    if (stat.isDirectory()) hashes(root, rel, pins);
    else {
      required(stat.isFile() && stat.nlink === 1, 'Unexpected linked or non-regular payload file: ' + rel);
      pins[rel] = digest(path.join(root, rel));
    }
  }
  return pins;
}
function nativeFile(arch) { return 'desktop/macos-lock-' + arch + '.node'; }
function fileSet(pins) { return Object.keys(pins).sort().join('\n'); }
function samePins(actual, expected) {
  return fileSet(actual) === fileSet(expected) &&
    Object.keys(actual).every(name => expected[name] === actual[name]);
}

function checkApp(bundle, arch, expectedMode='offline-test') {
  const layout = inspectBundle(bundle, arch);
  const root = layout.appDirectory;
  const pkg = json(path.join(root, 'package.json'));
  const build = json(path.join(root, 'integration-build.json'));
  required(pkg.productName === appName && pkg.main === layout.main &&
    fs.lstatSync(path.join(root, pkg.main)).isFile(), 'Unexpected product or launcher');
  required(macosInstallMode(build) === expectedMode, 'Unexpected installed execution mode');
  const files = hashes(root);
  const names = Object.keys(files);
  if(expectedMode==='user-native'){
    required(names.filter(n=>n.startsWith('workbench-source/')).sort().join('\n') ===
      [...legacyDistributionFiles].sort().join('\n'), 'Unexpected legacy distribution files');
    const routes=json(path.join(root,'shared/byteplus-route-contract.json'));
    const images=json(path.join(root,'shared/byteplus-image-models.json'));
    const video=json(path.join(root,'shared/byteplus-video-route.json'));
    required(routes.models.every(m=>m.selectorValue===null&&m.selectorProvenance==='INSTALLATION_UNCONFIGURED') &&
      images.models.every(m=>!m.endpointRoute||m.endpointRoute.id===null&&m.endpointRoute.declaredProject===null) &&
      video.endpointId===null&&video.source==='INSTALLATION_UNCONFIGURED',
      'Supplier settings must start without an Endpoint or declared project');
  }
  const addon = nativeFile(arch);
  required(names.filter(n => n.endsWith('.node')).join('\n') === addon, 'Unexpected native addon set');
  required(!names.some(n => /(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|node_modules(?:\/|$)|runtime(?:\/|$)|data(?:\/|$)|qa(?:\/|$)|fixtures(?:\/|$)|[^/]*(?:darwin-.*-smoke|darwin-c6-app-driver|darwin-stdio-client)[^/]*\.cjs$|[^/]+\.(?:sqlite[0-9]*|db|pem|key|p12|pfx|log|jsonl)$)/i.test(n)),
    'Runtime, fixture, credential or other private data found in app payload');
  const { PORTABLE_PROOF_SHA } = require('../desktop/c6-protected-sources.cjs');
  const proof = json(path.join(root, 'review/SOURCE-BEFORE.json'));
  required(proof.version === 3 && proof.policy === 'review/PORTABLE-PROTECTION.json' &&
    proof.policySha256 === PORTABLE_PROOF_SHA &&
    JSON.stringify(proof.additionalProtectedRoots) === '["."]' &&
    files[proof.policy] === PORTABLE_PROOF_SHA && !files['review/SOURCE-ORIGIN.json'],
    'Local portable protection does not match the reviewed policy');
  const bridge = json(path.join(root, 'desktop/mcp/native-bridge-pins.json')).files;
  const entries = ['tools/connect-native-codex.cjs','desktop/mcp/external-adapter.cjs',
    'desktop/mcp/darwin-local-bridge.cjs',addon].sort();
  required(fileSet(bridge) === entries.join('\n') && entries.every(n => bridge[n] === files[n]) &&
    bridge[addon], 'Darwin bridge pins do not match actual bytes');
  const runtime = json(path.join(root, 'desktop/mcp/external-runtime.json'));
  required(runtime.disabled === false && runtime.codeRoot === '.' && runtime.runtimeRoot === 'runtime' &&
    runtime.darwinBridge?.version === 1 && runtime.darwinBridge.electronSha256 === layout.electron.sha256,
    'Darwin runtime pin or portable roots do not match');
  return { root, files, packageVersion:pkg.version, executableSha256:layout.electron.sha256 };
}
function checkNative(bundle, arch, mode) {
  const app = checkApp(bundle, arch, mode);
  const slices = output('/usr/bin/lipo', ['-archs', path.join(app.root,nativeFile(arch))]);
  required(slices === (arch === 'x64' ? 'x86_64' : 'arm64'), 'Native addon has wrong slices: ' + slices);
  const runtimeBundleIdentifier = output('/usr/libexec/PlistBuddy', [
    '-c','Print :CFBundleIdentifier',path.join(bundle,'Contents','Info.plist')]);
  required(runtimeBundleIdentifier.length > 0, 'Electron runtime identifier missing');
  return { ...app, runtimeBundleIdentifier };
}

function copyNotices(extracted, target) {
  const electronNotices = path.join(target, 'Electron');
  fs.mkdirSync(electronNotices,{recursive:true});
  for (const name of ['LICENSE','LICENSES.chromium.html']) {
    required(fs.statSync(path.join(extracted,name)).size > 0, 'Missing Electron notice ' + name);
    fs.copyFileSync(path.join(extracted,name),path.join(electronNotices,name));
  }
  const list=[];
  const lock = json(path.join(source,'package-lock.json'));
  for (const [name,pkg] of Object.entries(lock.packages)) {
    if (!name || pkg.dev === true) continue;
    const input=path.join(source,name);
    const licenseFiles=fs.readdirSync(input).filter(n => /^(licen[cs]e|notice|copying)(\.|$)/i.test(n));
    required(licenseFiles.length > 0, 'Missing runtime package notice for ' + name);
    const folder=path.join(target,name);
    fs.mkdirSync(folder,{recursive:true});
    for (const notice of licenseFiles) fs.copyFileSync(path.join(input,notice),path.join(folder,notice));
    list.push({packagePath:name,version:pkg.version,license:pkg.license ?? null,files:licenseFiles});
  }
  fs.writeFileSync(path.join(target,'npm-notices.json'),JSON.stringify(list,null,2)+'\n',{flag:'wx'});
}
function verify(directory, arch, mode) {
  const receipt=json(path.join(directory,manifest));
  const app=checkNative(path.join(directory,appName+'.app'),arch,mode);
  required(receipt.arch === arch && receipt.unsignedTest === true &&
    (receipt.executionMode ?? 'offline-test') === mode &&
    receipt.packageVersion === app.packageVersion && receipt.electronVersion === electronVersion &&
    receipt.electronArchiveSha256 === electronSha[arch] &&
    receipt.runtimeBundleIdentifier === app.runtimeBundleIdentifier &&
    receipt.executableSha256 === app.executableSha256 &&
    samePins(app.files,receipt.payloadFiles) &&
    samePins(hashes(path.join(directory,'ThirdPartyNotices')),receipt.noticeFiles) &&
    receipt.guideSha256 === digest(path.join(directory,'START-HERE.md')),
    'Package receipt or file mismatch');
  return receipt;
}
function build(arch, electronArchive, headers, destination, mode) {
  const input=fs.realpathSync(electronArchive), include=fs.realpathSync(headers);
  const target=path.resolve(destination);
  const out=path.join(fs.realpathSync(path.dirname(target)),path.basename(target));
  const inside=path.relative(fs.realpathSync(source),out);
  required(path.isAbsolute(inside) || inside.split(path.sep)[0] === '..', 'Choose an output outside the source checkout');
  required(!fs.existsSync(out), 'Choose a fresh output directory');
  required(digest(input) === electronSha[arch], 'Electron archive hash mismatch');
  required(!fs.existsSync(path.join(source,nativeFile(arch))), 'Native build requires a fresh checkout');
  const revision=output('git',['rev-parse','HEAD']);
  run('git',['diff','--quiet','HEAD','--','package.json','package-lock.json','integration-build.json','review/PORTABLE-PROTECTION.json',...bundles]);
  const reviewed=output('git',['ls-files','-z','--',...bundles]).split('\0').filter(Boolean);
  const userNative=mode==='user-native';
  const payload=userNative ? reviewed.filter(n=>!n.startsWith('workbench-source/')||legacyDistributionFiles.includes(n)) : reviewed;
  run('npm',['run','build']);
  run(process.execPath,['tools/build-macos-lock.cjs',arch,include]);
  const built=hashes(path.join(source,'dist'));
  required(Object.keys(built).every(n => n==='index.html' || /^assets\/[a-zA-Z0-9_.-]+\.(?:js|css)$/.test(n)),
    'Unexpected renderer asset in Vite output');
  const expected=new Set([...payload,...Object.keys(built).map(n=>'dist/'+n),nativeFile(arch),
    'package.json','integration-build.json','review/PORTABLE-PROTECTION.json','review/SOURCE-BEFORE.json']);
  const version=json(path.join(source,'package.json')).version;
  required(/^\d+\.\d+\.\d+$/.test(version), 'Unexpected package version');
  const stem='AICG-Workbench-'+version+'-macOS-'+arch+(userNative?'-user-native':'')+'-unsigned-test';
  const temp=fs.realpathSync(os.tmpdir()), work=fs.mkdtempSync(path.join(temp,'aicg-mac-package-'));
  try {
    const extracted=path.join(work,'electron'), stage=path.join(work,stem);
    run('/usr/bin/ditto',['-x','-k',input,extracted]);
    fs.mkdirSync(stage);
    const bundle=path.join(stage,appName+'.app');
    fs.renameSync(path.join(extracted,'Electron.app'),bundle);
    assembleLocalBundle(bundle,arch,mode);
    const app=checkNative(bundle,arch,mode);
    required(Object.keys(app.files).length === expected.size && Object.keys(app.files).every(n=>expected.has(n)),
      'App payload differs from the reviewed file list plus generated outputs');
    const notices=path.join(stage,'ThirdPartyNotices');
    copyNotices(extracted,notices);
    const guide=path.join(stage,'START-HERE.md');
    fs.copyFileSync(path.join(source,userNative?'docs/START-HERE.macos-user-native.md':'docs/START-HERE.macos.md'),guide);
    const receipt={sourceRevision:revision,arch,unsignedTest:true,...(userNative?{executionMode:mode}:{}),packageVersion:app.packageVersion,
      electronVersion,electronArchiveSha256:electronSha[arch],runtimeBundleIdentifier:app.runtimeBundleIdentifier,
      executableSha256:app.executableSha256,payloadFiles:app.files,noticeFiles:hashes(notices),guideSha256:digest(guide)};
    fs.writeFileSync(path.join(stage,manifest),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
    verify(stage,arch,mode);
    const filename=stem+'.zip', zip=path.join(work,filename);
    run('/usr/bin/ditto',['-c','-k','--keepParent',stage,zip]);
    run('/usr/bin/unzip',['-tq',zip]);
    const sha256=digest(zip);
    fs.mkdirSync(out);
    fs.copyFileSync(zip,path.join(out,filename),fs.constants.COPYFILE_EXCL);
    fs.writeFileSync(path.join(out,'SHA256SUMS.txt'),sha256+'  '+filename+'\n',{flag:'wx'});
    console.log(JSON.stringify({filename,bytes:fs.statSync(zip).size,sha256,arch,sourceRevision:revision,
      runtimeBundleIdentifier:app.runtimeBundleIdentifier,executionMode:mode,unsignedTest:true},null,2));
  } finally {
    required(path.dirname(work) === temp && path.basename(work).startsWith('aicg-mac-package-'), 'Unexpected temporary destination');
    fs.rmSync(work,{recursive:true,force:true});
  }
}

if (require.main === module) {
  try {
    const [action,arch,...args]=process.argv.slice(2);
    const mode=args.at(-1)==='--user-native'?(args.pop(),'user-native'):'offline-test';
    required(process.platform === 'darwin' && Object.hasOwn(electronSha,arch) &&
      (action === 'build' && args.length === 3 && process.arch === arch || action === 'check' && args.length === 1),
      'Usage on macOS: package-macos-test.cjs build <arm64|x64> <Electron.zip> <Node headers/include/node> <new output> [--user-native]\n' +
      '                      package-macos-test.cjs check <arm64|x64> <extracted package directory> [--user-native]');
    if (action === 'build') build(arch,...args,mode);
    else {
      const result=verify(path.resolve(args[0]),arch,mode);
      console.log(JSON.stringify({arch,sourceRevision:result.sourceRevision,packageVersion:result.packageVersion,
        runtimeBundleIdentifier:result.runtimeBundleIdentifier,executionMode:mode,integrity:'verified',unsignedTest:true}));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode=1;
  }
}
module.exports={checkApp};
