'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function loadTsModule(relPath) {
  const full = path.join(ROOT, relPath);
  const src = fs.readFileSync(full, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true
    },
    fileName: full
  }).outputText;
  const mod = { exports: {} };
  const fn = vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname){\n${transpiled}\n})`,
    { filename: full }
  );
  fn(mod.exports, require, mod, full, path.dirname(full));
  return mod.exports;
}

test('Wave 1A #4: BytePlus BP.V and BP.I quick-setup with ep-... produce full BytePlus contract capabilities', () => {
  const { ApiUiService } = require('../desktop/api-ui-service.cjs');
  const byteplusHost = require('../desktop/byteplus-contract-host.cjs');
  const helpers = loadTsModule('src-v2/components/setup-engine-helpers.ts');
  const tmpDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aicg-w1a-bp-'));
  try {
    const svc = new ApiUiService(path.join(tmpDir, 'settings.json'));
    let seq = 0;
    const makeId = p => `${p}-bp-${++seq}`;
    const bpEng = helpers.ENGINE_CARDS.find(e => e.id === 'byteplus');
    assert.ok(bpEng);

    // Add BP.V video endpoint
    const snap1 = svc.read();
    const tplV = svc.template({ platformId: 'BP.V', variables: {}, connectionCount: 0 });
    const builtV = helpers.buildQuickModelChangeSet({
      snapshot: snap1,
      engine: bpEng,
      selectedPlatformId: 'BP.V',
      templateResult: tplV,
      wireId: 'ep-20261203-video01',
      mediaKind: 'VIDEO',
      sdUrl: '',
      makeId
    });
    svc.saveFromUi({
      expectedRevision: snap1.revision,
      change: builtV.changeSet,
      defaults: { [builtV.routingId]: {} }
    });

    // Add BP.I image endpoint
    const snap2 = svc.read();
    const tplI = svc.template({ platformId: 'BP.I', variables: {}, connectionCount: 1 });
    const builtI = helpers.buildQuickModelChangeSet({
      snapshot: snap2,
      engine: bpEng,
      selectedPlatformId: 'BP.I',
      templateResult: tplI,
      wireId: 'ep-20261203-image01',
      mediaKind: 'IMAGE',
      sdUrl: '',
      makeId
    });
    svc.saveFromUi({
      expectedRevision: snap2.revision,
      change: builtI.changeSet,
      defaults: { [builtI.routingId]: {} }
    });

    const caps = byteplusHost.capabilities(svc.state.config);
    assert.ok(caps[builtV.routingId]?.TEXT_TO_VIDEO, 'BP.V must expose TEXT_TO_VIDEO capability');
    assert.ok(caps[builtV.routingId]?.VIDEO_REFERENCE, 'BP.V must expose VIDEO_REFERENCE capability');
    assert.ok(caps[builtI.routingId]?.TEXT_TO_IMAGE, 'BP.I must expose TEXT_TO_IMAGE capability');
    assert.ok(caps[builtI.routingId]?.IMAGE_REFERENCE, 'BP.I must expose IMAGE_REFERENCE capability');
    assert.ok(caps[builtI.routingId]?.IMAGE_REFERENCE?.imageOperations?.includes('generate'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Wave 1A #5: Cancelling before-quit keeps CredentialVault alive; approved exit runs onDispose', async () => {
  const { install } = require('../desktop/c6-exit-policy.cjs');
  let disposed = 0;
  const app = new EventEmitter();
  const win = new EventEmitter();
  win.webContents = { send() {} };
  win.isDestroyed = () => false;
  win.close = () => {
    const ev = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    win.emit('close', ev);
  };
  const service = { graph: { projectId: 'p1', graphId: 'g1', revision: 1 }, dirty: true, stages: new Map(), closed: false, readOnly: false };
  const host = {
    activeProjectId: 'p1',
    savedRevision: 0,
    data: { editRevision: 1 },
    services: new Map([['p1', service]]),
    isDirty: () => true,
    active: () => service,
    close: async () => {}
  };
  const choices = [2, 1, 1]; // First quit -> cancel; second quit -> discard + confirm
  install({
    app,
    win,
    ipcMain: new EventEmitter(),
    trusted: () => {},
    host,
    getHost: () => host,
    getAgent: () => null,
    nativeWindows: { close() {} },
    memory: { clear() {} },
    onDispose: () => { disposed++; },
    busy: () => false,
    hasDraft: () => false,
    showMessageBox: async () => ({ response: choices.shift() })
  });

  // Trigger before-quit -> user cancels
  const ev1 = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  app.emit('before-quit', ev1);
  assert.equal(ev1.defaultPrevented, true);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(disposed, 0, 'cancelled before-quit must not close vault/credentials');

  // Trigger before-quit -> user confirms discard
  const ev2 = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  app.emit('before-quit', ev2);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(disposed, 1, 'approved exit must invoke onDispose once');
});

test('Wave 1A #6: prepareRestore succeeds during boot-error recovery when host.data is undefined', async () => {
  const { prepareRestore } = require('../desktop/restore-switch.cjs');
  const fakeBrokenHost = {
    data: undefined,
    services: new Map(),
    isDirty: () => false,
    refresh: () => { throw new Error('should not call refresh when data is undefined'); }
  };
  let activated = false;
  const restoredHost = { ok: true, close: async () => {} };
  const next = await prepareRestore({
    host: fakeBrokenHost,
    agent: null,
    hasDraft: () => false,
    openNext: async () => restoredHost,
    activate: async () => { activated = true; }
  });
  assert.equal(next, restoredHost);
  assert.equal(activated, true);
});

test('Wave 1A #7: timedNext preserves typed provider transport error codes while mapping plain errors to STREAM_NETWORK', async () => {
  const { timedNext } = require('../desktop/stream-download.cjs');
  await assert.rejects(
    timedNext({ next: async () => { throw Object.assign(new Error('timeout'), { code: 'GEMINI_TIMEOUT' }); } }, { ms: 1000 }),
    { code: 'GEMINI_TIMEOUT' }
  );
  await assert.rejects(
    timedNext({ next: async () => { throw Object.assign(new Error('limit'), { code: 'KLING_RESPONSE_LIMIT' }); } }, { ms: 1000 }),
    { code: 'KLING_RESPONSE_LIMIT' }
  );
  await assert.rejects(
    timedNext({ next: async () => { throw new Error('raw socket error'); } }, { ms: 1000 }),
    { code: 'STREAM_NETWORK' }
  );
  await assert.rejects(
    timedNext({ next: async () => { throw Object.assign(new Error('reset'), { code: 'ECONNRESET' }); } }, { ms: 1000 }),
    { code: 'STREAM_NETWORK' }
  );
});

test('Wave 1A #11: CredentialVault.status() does not block behind an in-flight useGemini() call', async () => {
  const { CredentialVault } = require('../desktop/credential-vault.cjs');
  const tmpDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aicg-w1a-vault-'));
  try {
    const fakeStorage = {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async str => Buffer.from('ENC:' + str, 'utf8'),
      decryptStringAsync: async buf => {
        const txt = buf.toString('utf8');
        return { result: txt.slice(4), shouldReEncrypt: false };
      }
    };
    const vault = new CredentialVault({ directory: tmpDir, safeStorage: fakeStorage, platform: 'win32' });
    const conn = {
      connectionId: 'conn-gemini-1',
      providerId: 'prov-gemini-1',
      kind: 'ORIGINAL',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      region: 'GLOBAL',
      authType: 'HEADER_KEY',
      protocolId: 'p1-01-G.I',
      protocolVersion: 'v1beta',
      archived: false
    };
    await vault.set(conn, 'synthetic-gemini-key-1234567890abcd', true);

    let releaseGemini;
    const geminiHold = new Promise(r => { releaseGemini = r; });
    let enteredGemini;
    const geminiEntered = new Promise(r => { enteredGemini = r; });

    const inFlight = vault.useGemini(conn, 'submit', async () => {
      enteredGemini();
      await geminiHold;
      return { ok: true };
    });
    await geminiEntered;

    // status() must resolve immediately without waiting for releaseGemini
    const statusResult = await Promise.race([
      vault.status(conn),
      new Promise((_, reject) => setTimeout(() => reject(new Error('STATUS_BLOCKED_BY_GEMINI')), 300))
    ]);
    assert.equal(statusResult.available, true);
    assert.equal(statusResult.state, 'REMEMBERED');

    releaseGemini();
    await inFlight;
    vault.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
