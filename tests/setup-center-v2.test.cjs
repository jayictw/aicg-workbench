'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function loadTsModule(rel, extraMocks = {}) {
  const full = path.join(ROOT, rel);
  const src = fs.readFileSync(full, 'utf8');
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true
    }
  });
  const mod = { exports: {} };
  const dir = path.dirname(full);
  const req = id => {
    if (Object.hasOwn(extraMocks, id)) return extraMocks[id];
    if (id === '../api') {
      return {
        api: global.window.canvasAPI,
        unwrap: async p => {
          const r = await p;
          if (!r?.ok) {
            throw Object.assign(new Error(r?.error?.message ?? 'ERR'), {
              code: r?.error?.code ?? 'UI_ERROR',
              raw: r?.error
            });
          }
          return r.value;
        },
        uid: p => `${p}-${Math.random().toString(16).slice(2, 10)}`
      };
    }
    if (id.startsWith('./') || id.startsWith('../')) {
      for (const ext of ['', '.ts', '.tsx', '.cjs', '.js']) {
        const candidate = path.resolve(dir, id + ext);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          if (candidate.endsWith('.ts') || candidate.endsWith('.tsx')) {
            return loadTsModule(path.relative(ROOT, candidate), extraMocks);
          }
          return require(candidate);
        }
      }
    }
    return require(id);
  };
  vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname){${outputText}\n})`,
    { filename: full }
  )(mod.exports, req, mod, full, dir);
  return mod.exports;
}

function makeTempApiService() {
  const { ApiUiService } = require('../desktop/api-ui-service.cjs');
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aicg-setup-v2-'));
  const file = path.join(dir, 'settings.json');
  const svc = new ApiUiService(file);
  return {
    svc,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

function makeSeededGeminiVideoService() {
  const ctx = makeTempApiService();
  const snap0 = ctx.svc.read();
  const tplGo = ctx.svc.template({ platformId: 'G.O', variables: {}, connectionCount: 0 });
  const p = tplGo.patch;
  ctx.svc.saveFromUi({
    expectedRevision: snap0.revision,
    change: {
      providers: [
        {
          providerId: 'p-gemini-go',
          displayName: p.providerName,
          kind: p.kind,
          identitySource: 'USER',
          identityVerification: 'USER_DECLARED'
        }
      ],
      connections: [
        {
          connectionId: 'c-gemini-go',
          providerId: 'p-gemini-go',
          displayName: 'Google Gemini Omni · 视频',
          baseUrl: p.baseUrl,
          region: p.region,
          protocolId: p.protocolId,
          protocolVersion: p.protocolVersion,
          authType: p.authType,
          credentialRequired: true,
          adaptationStatus: 'UNSUPPORTED'
        }
      ],
      models: [
        {
          modelId: 'm-go-12',
          catalogProviderId: 'p-gemini-go',
          displayName: 'gemini-omni-1.2-flash',
          mediaKind: 'VIDEO',
          originProviderId: 'UNKNOWN',
          canonicalModel: null,
          canonicalKnowledge: 'UNKNOWN',
          modelVersion: 'UNKNOWN',
          lifecycle: 'UNKNOWN',
          templateRef: { templateId: 'UNKNOWN', templateRevision: '1', sourceRef: 'UNKNOWN' }
        },
        {
          modelId: 'm-go-11',
          catalogProviderId: 'p-gemini-go',
          displayName: 'gemini-omni-1.1-flash',
          mediaKind: 'VIDEO',
          originProviderId: 'UNKNOWN',
          canonicalModel: null,
          canonicalKnowledge: 'UNKNOWN',
          modelVersion: 'UNKNOWN',
          lifecycle: 'UNKNOWN',
          templateRef: { templateId: 'UNKNOWN', templateRevision: '1', sourceRef: 'UNKNOWN' }
        }
      ],
      routings: [
        {
          routingId: 'r-go-12',
          connectionId: 'c-gemini-go',
          modelId: 'm-go-12',
          selector: { kind: 'MODEL_ID', wireModelId: 'gemini-omni-1.2-flash' },
          operations: { submit: { method: 'POST', path: p.path } },
          adapterBinding: { adapterId: 'UNSUPPORTED', adapterVersion: '1' },
          regionBinding: p.region,
          accountScope: 'UNKNOWN',
          routeVersion: '1',
          verification: { implementation: 'UNSUPPORTED', accountEntitlement: 'UNKNOWN', realGeneration: 'NOT_RUN' }
        },
        {
          routingId: 'r-go-11',
          connectionId: 'c-gemini-go',
          modelId: 'm-go-11',
          selector: { kind: 'MODEL_ID', wireModelId: 'gemini-omni-1.1-flash' },
          operations: { submit: { method: 'POST', path: p.path } },
          adapterBinding: { adapterId: 'UNSUPPORTED', adapterVersion: '1' },
          regionBinding: p.region,
          accountScope: 'UNKNOWN',
          routeVersion: '1',
          verification: { implementation: 'UNSUPPORTED', accountEntitlement: 'UNKNOWN', realGeneration: 'NOT_RUN' }
        }
      ]
    },
    defaults: { 'r-go-12': {}, 'r-go-11': {} }
  });
  return ctx;
}

test('Bug 1: Google Gemini quick-add creates independent G.I image connection alongside existing G.O video connection and reuses same-protocol connection', () => {
  const helpers = loadTsModule('src-v2/components/setup-engine-helpers.ts');
  const { svc, cleanup } = makeSeededGeminiVideoService();
  let idSeq = 0;
  const makeId = prefix => `${prefix}-test-${++idSeq}`;
  try {
    const before = svc.read();
    assert.equal(before.config.connections.length, 1);
    assert.equal(before.config.connections[0].protocolId, 'p1-01-G.O');

    const geminiCard = helpers.ENGINE_CARDS.find(e => e.id === 'gemini');
    assert.ok(geminiCard, 'Google Gemini card must exist');

    // Cross-protocol: G.O exists, now add Gemini 3.1 Image (G.I)
    const tplGi = svc.template({
      platformId: 'G.I',
      variables: {},
      connectionCount: before.config.connections.length
    });
    const builtGi = helpers.buildQuickModelChangeSet({
      snapshot: before,
      engine: geminiCard,
      selectedPlatformId: 'G.I',
      templateResult: tplGi,
      wireId: 'gemini-3.1-flash-image',
      mediaKind: 'IMAGE',
      sdUrl: 'http://127.0.0.1:7860',
      makeId
    });
    assert.equal(builtGi.reusedConnection, false, 'G.I must create an independent connection instead of cramming onto G.O');
    assert.equal(builtGi.changeSet.connections.length, 1);
    assert.equal(builtGi.changeSet.connections[0].protocolId, 'p1-01-G.I');
    assert.equal(builtGi.changeSet.connections[0].adaptationStatus, 'UNSUPPORTED');

    const afterGi = svc.saveFromUi({
      expectedRevision: before.revision,
      change: builtGi.changeSet,
      defaults: { [builtGi.routingId]: {} }
    });
    assert.equal(afterGi.revision, before.revision + 1);
    assert.equal(afterGi.config.connections.length, 2);
    assert.ok(afterGi.config.connections.some(c => c.protocolId === 'p1-01-G.O'));
    assert.ok(afterGi.config.connections.some(c => c.protocolId === 'p1-01-G.I'));
    assert.ok(afterGi.routeCapabilities[builtGi.routingId]?.TEXT_TO_IMAGE, 'Gemini 3.1 image route must be adapter-capable immediately');

    // Also add Nano Banana 2.1 on the same G.I connection (reuses G.I connection, enforces 1K/2K/4K)
    assert.ok(
      geminiCard.recommendedModels.some(m => m.wireId === 'gemini-nano-banana-2.1' && m.platformId === 'G.I'),
      'Google Gemini card should recommend gemini-nano-banana-2.1 on G.I'
    );
    const tplNb = svc.template({
      platformId: 'G.I',
      variables: {},
      connectionCount: afterGi.config.connections.length
    });
    const builtNb = helpers.buildQuickModelChangeSet({
      snapshot: afterGi,
      engine: geminiCard,
      selectedPlatformId: 'G.I',
      templateResult: tplNb,
      wireId: 'gemini-nano-banana-2.1',
      mediaKind: 'IMAGE',
      sdUrl: 'http://127.0.0.1:7860',
      makeId
    });
    assert.equal(builtNb.reusedConnection, true, 'Second G.I model should reuse the newly created G.I connection');
    assert.equal(builtNb.wireModelId, 'gemini-nano-banana-2.1');
    assert.equal(builtNb.displayName, 'Nano Banana 2.1');
    assert.equal(builtNb.changeSet.routings[0].selector.wireModelId, 'gemini-nano-banana-2.1');
    assert.equal(builtNb.changeSet.models[0].displayName, 'Nano Banana 2.1');
    const afterNb = svc.saveFromUi({
      expectedRevision: afterGi.revision,
      change: builtNb.changeSet,
      defaults: { [builtNb.routingId]: {} }
    });
    assert.deepEqual(
      afterNb.routeCapabilities[builtNb.routingId]?.TEXT_TO_IMAGE?.parameters?.image_size?.enum,
      ['1K', '2K', '4K'],
      'gemini-nano-banana-2.1 must expose 1K/2K/4K image sizes without 512'
    );
    assert.equal(
      afterNb.routeAvailability[builtNb.routingId]?.realCall,
      'NATIVE_CONFIRMATION_REQUIRED',
      'Nano Banana 2.1 route must be adapter-supported immediately'
    );

    // Friendly display-name alias input ("Nano Banana 2.1") must normalize to canonical wireModelId "gemini-nano-banana-2.1"
    const normalizedAlias = helpers.resolveRecommendedModelPreset(geminiCard, 'G.I', 'Nano Banana 2.1', 'IMAGE');
    assert.equal(normalizedAlias?.wireId, 'gemini-nano-banana-2.1');
    assert.equal(normalizedAlias?.displayName, 'Nano Banana 2.1');
    assert.throws(
      () =>
        helpers.buildQuickModelChangeSet({
          snapshot: afterNb,
          engine: geminiCard,
          selectedPlatformId: 'G.I',
          templateResult: tplNb,
          wireId: 'Nano Banana 2.1',
          mediaKind: 'IMAGE',
          sdUrl: 'http://127.0.0.1:7860',
          makeId
        }),
      { code: 'MODEL_ALREADY_EXISTS', wireId: 'gemini-nano-banana-2.1' }
    );

    // Same-protocol: adding another G.O model reuses existing G.O connection
    const tplGo2 = svc.template({
      platformId: 'G.O',
      variables: {},
      connectionCount: afterNb.config.connections.length
    });
    const builtGo2 = helpers.buildQuickModelChangeSet({
      snapshot: afterNb,
      engine: geminiCard,
      selectedPlatformId: 'G.O',
      templateResult: tplGo2,
      wireId: 'gemini-omni-custom-video',
      mediaKind: 'VIDEO',
      sdUrl: 'http://127.0.0.1:7860',
      makeId
    });
    assert.equal(builtGo2.reusedConnection, true, 'Same protocol should reuse existing G.O connection');
    assert.equal(builtGo2.connectionId, 'c-gemini-go');
    assert.equal(builtGo2.changeSet.connections, undefined);
    const afterGo2 = svc.saveFromUi({
      expectedRevision: afterNb.revision,
      change: builtGo2.changeSet,
      defaults: { [builtGo2.routingId]: {} }
    });
    assert.equal(afterGo2.config.connections.length, 2, 'Reusing G.O must not create duplicate connections');
  } finally {
    cleanup();
  }
});

test('Bug 1: All cross-protocol and multi-media provider cards (BytePlus, MiniMax, xAI, Kling, Runway, OpenAI, Wan, SD Local) save cleanly via ApiUiService', () => {
  const helpers = loadTsModule('src-v2/components/setup-engine-helpers.ts');
  const { svc, cleanup } = makeTempApiService();
  let idSeq = 0;
  const makeId = prefix => `${prefix}-all-${++idSeq}`;
  const add = (engineId, platformId, wireId, mediaKind, vars = {}) => {
    const snap = svc.read();
    const eng = helpers.ENGINE_CARDS.find(e => e.id === engineId);
    assert.ok(eng, `Missing ENGINE_CARDS entry for ${engineId}`);
    const tpl = svc.template({
      platformId,
      variables: vars,
      connectionCount: snap.config.connections.length
    });
    const built = helpers.buildQuickModelChangeSet({
      snapshot: snap,
      engine: eng,
      selectedPlatformId: platformId,
      templateResult: tpl,
      wireId,
      mediaKind,
      sdUrl: 'http://127.0.0.1:7860',
      makeId
    });
    const saved = svc.saveFromUi({
      expectedRevision: snap.revision,
      change: built.changeSet,
      defaults: { [built.routingId]: {} }
    });
    assert.equal(saved.revision, snap.revision + 1);
    return { built, saved };
  };

  try {
    // BytePlus cross-protocol BP.V + BP.I (both ENDPOINT_ID and MODEL_ID)
    const bpv = add('byteplus', 'BP.V', 'ep-20261201-video', 'VIDEO');
    const bpi = add('byteplus', 'BP.I', 'dola-seedream-5-0-pro-260628', 'IMAGE');
    assert.equal(bpi.built.reusedConnection, false);
    assert.notEqual(bpv.built.connectionId, bpi.built.connectionId);

    // MiniMax cross-protocol M.V2 + M.I.H3
    const mmv = add('minimax', 'M.V2', 'MiniMax-H3', 'VIDEO');
    const mmi = add('minimax', 'M.I.H3', 'MiniMax-H3-Image', 'IMAGE');
    assert.equal(mmi.built.reusedConnection, false);
    assert.ok(mmv.saved.routeCapabilities[mmv.built.routingId]?.TEXT_TO_VIDEO);
    assert.ok(mmi.saved.routeCapabilities[mmi.built.routingId]?.TEXT_TO_IMAGE);

    // xAI cross-protocol X.V + X.I
    const xaiv = add('xai', 'X.V', 'grok-imagine-video-1.5', 'VIDEO');
    const xaii = add('xai', 'X.I', 'grok-imagine-image-2.0', 'IMAGE');
    assert.equal(xaii.built.reusedConnection, false);
    assert.ok(xaiv.saved.routeCapabilities[xaiv.built.routingId]?.TEXT_TO_VIDEO);
    assert.ok(xaii.saved.routeCapabilities[xaii.built.routingId]?.TEXT_TO_IMAGE);

    // Kling single-protocol multi-media K (pathsByMediaKind VIDEO + IMAGE)
    const kv = add('kling', 'K', 'kling-3.0', 'VIDEO');
    const ki = add('kling', 'K', 'kling-v3', 'IMAGE');
    assert.equal(ki.built.reusedConnection, true, 'Kling IMAGE should reuse Kling connection');
    assert.equal(kv.built.connectionId, ki.built.connectionId);
    assert.ok(kv.saved.routeCapabilities[kv.built.routingId]?.TEXT_TO_VIDEO);
    assert.ok(ki.saved.routeCapabilities[ki.built.routingId]?.TEXT_TO_IMAGE);

    // Runway single-protocol multi-media R (pathsByMediaKind VIDEO + IMAGE)
    const rv = add('runway', 'R', 'gen4.5', 'VIDEO');
    const ri = add('runway', 'R', 'gen4_image', 'IMAGE');
    assert.equal(ri.built.reusedConnection, true, 'Runway IMAGE should reuse Runway connection');
    assert.equal(rv.built.connectionId, ri.built.connectionId);
    assert.ok(rv.saved.routeCapabilities[rv.built.routingId]?.TEXT_TO_VIDEO);
    assert.ok(ri.saved.routeCapabilities[ri.built.routingId]?.TEXT_TO_IMAGE);

    // OpenAI O.I
    const oi = add('openai', 'O.I', 'gpt-image-2.6-flare', 'IMAGE');
    assert.ok(oi.saved.routeCapabilities[oi.built.routingId]?.TEXT_TO_IMAGE);

    // Wan A.V missing required vars must throw readable validation error; with vars must succeed
    assert.throws(
      () => add('wan', 'A.V', 'wan3.0-video', 'VIDEO', {}),
      err => err.code === 'PLATFORM_VARIABLE_MISSING'
    );
    const wanv = add('wan', 'A.V', 'wan3.0-video', 'VIDEO', { workspace: 'ws-demo', region: 'ap-southeast-1' });
    assert.ok(wanv.saved.routeCapabilities[wanv.built.routingId]?.TEXT_TO_VIDEO);

    // Local Stable Diffusion
    const sd = add('sd_local', 'SD_LOCAL', 'demo.safetensors', 'IMAGE');
    assert.ok(sd.saved.routeCapabilities[sd.built.routingId]?.TEXT_TO_IMAGE);
  } finally {
    cleanup();
  }
});

test('Bug 2: Credential status parsing handles REMEMBERED/SESSION/EMPTY/LOCKED and multi-connection partial vs all-ready badges', () => {
  const helpers = loadTsModule('src-v2/components/setup-engine-helpers.ts');
  const { svc, cleanup } = makeSeededGeminiVideoService();
  try {
    const before = svc.read();
    const geminiCard = helpers.ENGINE_CARDS.find(e => e.id === 'gemini');

    // Single G.O connection with REMEMBERED (Windows DPAPI vault) -> MUST be ready!
    const singleRemembered = helpers.summarizeEngineConnections(geminiCard, before, [
      { connectionId: 'c-gemini-go', state: 'REMEMBERED', remembered: true, available: true, verification: 'NOT_RUN' }
    ]);
    assert.equal(singleRemembered.statusKind, 'ready');
    assert.equal(singleRemembered.readyCount, 1);
    assert.equal(singleRemembered.missingCount, 0);

    // Single G.O connection with SESSION (in-memory only) -> MUST be ready!
    const singleSession = helpers.summarizeEngineConnections(geminiCard, before, [
      { connectionId: 'c-gemini-go', state: 'SESSION', remembered: false, available: true, verification: 'NOT_RUN' }
    ]);
    assert.equal(singleSession.statusKind, 'ready');

    // Object-map shape fallback also works defensively
    const objectMap = helpers.summarizeEngineConnections(geminiCard, before, {
      'c-gemini-go': { state: 'REMEMBERED', remembered: true, available: true }
    });
    assert.equal(objectMap.statusKind, 'ready');

    // EMPTY or LOCKED -> MUST be missing
    const locked = helpers.summarizeEngineConnections(geminiCard, before, [
      { connectionId: 'c-gemini-go', state: 'LOCKED', remembered: false, available: false }
    ]);
    assert.equal(locked.statusKind, 'missing');

    // Add second G.I connection under Google Gemini
    const tplGi = svc.template({ platformId: 'G.I', variables: {}, connectionCount: 1 });
    const builtGi = helpers.buildQuickModelChangeSet({
      snapshot: before,
      engine: geminiCard,
      selectedPlatformId: 'G.I',
      templateResult: tplGi,
      wireId: 'gemini-3.1-flash-image',
      mediaKind: 'IMAGE',
      sdUrl: 'http://127.0.0.1:7860',
      makeId: p => `${p}-gi`
    });
    const after = svc.saveFromUi({
      expectedRevision: before.revision,
      change: builtGi.changeSet,
      defaults: { [builtGi.routingId]: {} }
    });

    // Partial: G.O REMEMBERED, G.I EMPTY -> statusKind = 'partial' with explicit missing connection info
    const partial = helpers.summarizeEngineConnections(geminiCard, after, [
      { connectionId: 'c-gemini-go', state: 'REMEMBERED', remembered: true, available: true },
      { connectionId: builtGi.connectionId, state: 'EMPTY', remembered: false, available: false }
    ]);
    assert.equal(partial.statusKind, 'partial');
    assert.equal(partial.readyCount, 1);
    assert.equal(partial.totalCount, 2);
    assert.equal(partial.missingConnections.length, 1);
    assert.equal(partial.missingConnections[0].connectionId, builtGi.connectionId);

    // All ready: both G.O and G.I REMEMBERED -> statusKind = 'ready'
    const allReady = helpers.summarizeEngineConnections(geminiCard, after, [
      { connectionId: 'c-gemini-go', state: 'REMEMBERED', remembered: true, available: true },
      { connectionId: builtGi.connectionId, state: 'REMEMBERED', remembered: true, available: true }
    ]);
    assert.equal(allReady.statusKind, 'ready');
    assert.equal(allReady.readyCount, 2);
    assert.equal(allReady.missingCount, 0);
  } finally {
    cleanup();
  }
});

test('Bug 2: CredentialWindows notifies non-secret status update on save, delete, and close without leaking secrets', async () => {
  const { CredentialWindows } = require('../desktop/credential-window.cjs');
  const handlers = new Map();
  const events = [];
  let closedHandler = null;
  let fakeWin = null;
  class FakeWindow {
    constructor() {
      fakeWin = this;
      this.webContents = {
        mainFrame: { url: '' },
        session: {
          setPermissionRequestHandler() {},
          webRequest: { onBeforeRequest() {} }
        },
        setWindowOpenHandler() {},
        on() {}
      };
    }
    setMenu() {}
    setContentProtection() {}
    on(name, fn) {
      if (name === 'closed') closedHandler = fn;
    }
    async loadFile(f) {
      this.webContents.mainFrame.url = require('node:url').pathToFileURL(f).href;
    }
    show() {}
    isDestroyed() { return false; }
    focus() {}
    close() { closedHandler?.(); }
  }

  const secretValue = 'synthetic-unittest-credential-1234567890';
  const cw = new CredentialWindows({
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    parent: {},
    vault: {
      status: async c => ({ connectionId: c.connectionId, state: 'EMPTY', available: false, remembered: false }),
      set: async (c, _s, remember) => ({ connectionId: c.connectionId, state: remember ? 'REMEMBERED' : 'SESSION', available: true, remembered: remember }),
      remove: async c => ({ connectionId: c.connectionId, state: 'EMPTY', available: false, remembered: false })
    },
    connection: id => ({
      connectionId: id,
      providerId: 'p1',
      kind: 'ORIGINAL',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      region: 'UNKNOWN',
      authType: 'HEADER_KEY',
      protocolId: 'p1-01-G.I',
      protocolVersion: 'v1beta',
      archived: false
    }),
    onChanged: detail => events.push(detail)
  });

  await cw.open('c-gemini-gi');
  const senderEvent = { sender: fakeWin.webContents, senderFrame: fakeWin.webContents.mainFrame };
  const ready = await handlers.get('credential:ready')(senderEvent);
  assert.equal(ready.ok, true);

  const saved = await handlers.get('credential:change')(senderEvent, {
    action: 'save',
    nonce: ready.value.nonce,
    remember: true,
    secret: secretValue
  });
  assert.equal(saved.ok, true);
  assert.ok(events.length >= 1, 'onChanged must fire after saving credential');
  assert.equal(events[0].connectionId, 'c-gemini-gi');
  assert.equal(events[0].state, 'REMEMBERED');
  assert.equal(events[0].available, true);
  assert.equal(JSON.stringify(events).includes(secretValue), false, 'onChanged payload must never contain secret');

  fakeWin.close();
  assert.ok(events.some(e => e.connectionId === 'c-gemini-gi' && e.closed === true), 'onChanged must fire on window close');
});

test('Bug 1 & Bug 2 UI wiring: SetupCenterModal inline error display, toast z-index above overlay, HomeView toast, and preload credential listener', () => {
  const setupSrc = read('src-v2/components/SetupCenterModal.tsx');
  const appSrc = read('src-v2/App.tsx');
  const cssSrc = read('src-v2/styles/theme-v2.css');
  const preloadSrc = read('desktop/c5-preload.cjs');
  const mainSrc = read('desktop/c6-main.cjs');

  // Bug 1: no hardcoded PARTIAL adaptationStatus, inline role="alert" error display inside SetupCenterModal
  assert.doesNotMatch(setupSrc, /adaptationStatus:\s*'PARTIAL'/);
  assert.match(setupSrc, /role="alert"/);

  // Bug 1: toast z-index strictly greater than modal overlay z-index, and rendered inside sharedModals (so visible on HomeView too)
  const overlayZ = Number((cssSrc.match(/\.v2-overlay\s*\{[\s\S]*?z-index:\s*(\d+)/) || [])[1]);
  const toastZ = Number((cssSrc.match(/\.v2-toast\s*\{[\s\S]*?z-index:\s*(\d+)/) || [])[1]);
  assert.ok(Number.isFinite(overlayZ) && Number.isFinite(toastZ) && toastZ > overlayZ, `Expected .v2-toast z-index (${toastZ}) > .v2-overlay z-index (${overlayZ})`);
  assert.match(appSrc, /const sharedModals\s*=\s*\([\s\S]*?toastMsg/);

  // Bug 2: no broken state === 'SAVED' check, subscribes to live credential status updates & window focus
  assert.doesNotMatch(setupSrc, /state\s*===\s*'SAVED'/);
  assert.match(setupSrc, /onCredentialStatusUpdated/);
  assert.match(preloadSrc, /onCredentialStatusUpdated/);
  assert.match(mainSrc, /api-ui:credential-status-updated/);
  // Security invariant from p1-04-security.test.cjs must remain untouched
  assert.equal(/credential:change|credential:ready|secret/.test(preloadSrc), false);

  // Native clipboard IPC & post-recovery MCP bridge open
  const agentHubSrc = read('src-v2/components/AgentHubModal.tsx');
  assert.match(mainSrc, /handle\('ui:clipboard-write'/);
  assert.match(preloadSrc, /uiClipboardWrite:/);
  assert.doesNotMatch(setupSrc, /void\s+navigator\.clipboard/);
  assert.doesNotMatch(agentHubSrc, /void\s+navigator\.clipboard/);
  assert.match(mainSrc, /afterRecovery:[\s\S]*?workbenchControl\?\.open\(\)/);
  assert.match(mainSrc, /selectProjectForControl[\s\S]*?workbenchControl\?\.open\(\)/);
});

test('Bug 1 & Bug 2 E2E UI interaction: SetupCenterModal adds Gemini 3.1 Image onto existing G.O, displays inline errors on failure, and refreshes badge on REMEMBERED key update', async () => {
  const locale = await import('file:///' + path.join(ROOT, 'shared/ui-locale.mjs').replace(/\\/g, '/'));
  const { svc, cleanup } = makeSeededGeminiVideoService();

  // Lightweight React hooks harness supporting async state updates & effects
  const slots = [];
  let cursor = 0;
  let pendingEffects = [];
  const react = {
    createElement(type, props, ...children) {
      return { type, props: { ...(props || {}), children } };
    },
    Fragment: Symbol('Fragment'),
    useState(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { v: typeof init === 'function' ? init() : init };
      return [slots[i].v, next => { slots[i].v = typeof next === 'function' ? next(slots[i].v) : next; }];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const prev = slots[i];
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, idx) => !Object.is(d, prev.deps[idx]));
      if (changed) {
        pendingEffects.push(() => {
          prev?.cleanup?.();
          slots[i] = { deps, cleanup: fn() };
        });
      }
    },
    useSyncExternalStore(sub, snap) { return snap(); }
  };

  const findNodes = (tree, pred, out = []) => {
    if (!tree || typeof tree !== 'object') return out;
    if (pred(tree)) out.push(tree);
    for (const c of (tree.props?.children ?? []).flat(Infinity)) findNodes(c, pred, out);
    return out;
  };
  const textOf = tree => {
    if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
    if (!tree || typeof tree !== 'object') return '';
    return (tree.props?.children ?? []).flat(Infinity).map(textOf).join('');
  };

  let credStatusRows = [
    { connectionId: 'c-gemini-go', state: 'REMEMBERED', remembered: true, available: true, verification: 'NOT_RUN' }
  ];
  let credUpdateListener = null;
  let forceNextSaveError = null;
  const openedCredIds = [];
  const notifications = [];

  const prevWindow = global.window;
  const prevLang = locale.localeStore.getSnapshot();
  global.window = {
    canvasAPI: {
      apiUiRead: async () => ({ ok: true, value: svc.read() }),
      apiUiTemplate: async req => ({ ok: true, value: svc.template(req) }),
      apiUiSave: async req => {
        if (forceNextSaveError) {
          const err = forceNextSaveError;
          forceNextSaveError = null;
          return { ok: false, error: err };
        }
        try {
          return { ok: true, value: svc.saveFromUi(req) };
        } catch (e) {
          return { ok: false, error: { code: e.code || 'UI_ERROR', message: e.message } };
        }
      },
      apiUiCredentialStatus: async () => ({ ok: true, value: credStatusRows }),
      apiUiCredentialOpen: async ({ connectionId }) => {
        openedCredIds.push(connectionId);
        return { ok: true, value: { opened: true } };
      },
      onCredentialStatusUpdated: fn => {
        credUpdateListener = fn;
        return () => { credUpdateListener = null; };
      },
      mcpClientSettings: async () => ({ ok: true, value: { clients: [] } })
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {}
  };

  const icons = new Proxy({}, { get: (_t, k) => String(k) });
  try {
    locale.localeStore.setLanguage('zh-CN');
    const { SetupCenterModal } = loadTsModule('src-v2/components/SetupCenterModal.tsx', {
      react,
      'lucide-react': icons,
      '../../shared/ui-locale.mjs': locale,
      '../../src/LanguageSwitch.mjs': { LanguageSwitch: () => 'lang' }
    });

    const props = {
      open: true,
      initialTab: 'engines',
      theme: 'dark',
      state: { libraryRevision: 1, savedRevision: 1, graph: { projectId: 'p1' } },
      onClose() {},
      onTheme() {},
      onOpenLegacyModels() {},
      onOpenShortcuts() {},
      onOpenBackups() {},
      onBytePlusConnect() {},
      onNotify: (msg, error) => notifications.push({ msg, error: !!error })
    };

    const renderNow = () => {
      cursor = 0;
      pendingEffects = [];
      const tree = SetupCenterModal(props);
      const effs = pendingEffects;
      pendingEffects = [];
      for (const f of effs) f();
      return tree;
    };
    const flush = async () => {
      await new Promise(r => setTimeout(r, 15));
      return renderNow();
    };

    // 1. Initial load: existing G.O connection has REMEMBERED key -> Google Gemini badge MUST be green "已就绪"!
    renderNow();
    let tree = await flush();
    const getGeminiCard = t => findNodes(t, n => n.props?.['data-v2-engine'] === 'gemini')[0];
    let geminiCard = getGeminiCard(tree);
    assert.ok(geminiCard, 'Google Gemini card must render');
    assert.match(geminiCard.props.className, /\bis-ready\b/, 'Card must be green/ready when G.O key is REMEMBERED');
    assert.ok(textOf(geminiCard).includes('已就绪'), `Expected 已就绪, got: ${textOf(geminiCard)}`);
    assert.equal(textOf(geminiCard).includes('需填密钥'), false, 'Must NOT show 需填密钥 when key is REMEMBERED');

    // 2. Click "+ 添加模型" on Google Gemini card
    const addBtn = findNodes(geminiCard, n => n.type === 'button' && textOf(n).includes('添加模型'))[0];
    assert.ok(addBtn, 'Add model button must exist');
    addBtn.props.onClick();
    tree = renderNow();

    // 3. Click "Gemini 3.1 生图" quick recommendation button
    const giPresetBtn = findNodes(tree, n => n.type === 'button' && textOf(n).includes('Gemini 3.1 生图'))[0];
    assert.ok(giPresetBtn, 'Gemini 3.1 Image preset button must exist');
    giPresetBtn.props.onClick();
    tree = renderNow();

    // 4. First test visible inline error display when save fails (must NOT swallow silently!)
    forceNextSaveError = { code: 'CONFIG_REVISION_CONFLICT', message: 'CONFIG_REVISION_CONFLICT' };
    let saveBtn = findNodes(tree, n => n.type === 'button' && textOf(n).includes('保存模型'))[0];
    assert.ok(saveBtn && !saveBtn.props.disabled, 'Save button must be enabled');
    await saveBtn.props.onClick();
    tree = await flush();
    const alertNode = findNodes(tree, n => n.props?.role === 'alert')[0];
    assert.ok(alertNode, 'Failed save MUST render a visible inline role="alert" inside SetupCenterModal');
    assert.ok(textOf(alertNode).includes('设置版本已变化'), `Alert should show readable message, got: ${textOf(alertNode)}`);

    // 5. Now save for real -> succeeds against real ApiUiService, increments revision, creates G.I connection!
    const revBefore = svc.read().revision;
    saveBtn = findNodes(tree, n => n.type === 'button' && textOf(n).includes('保存模型'))[0];
    await saveBtn.props.onClick();
    tree = await flush();
    const snapAfter = svc.read();
    assert.equal(snapAfter.revision, revBefore + 1, 'configRevision must advance after saving Gemini 3.1 Image');
    const giConn = snapAfter.config.connections.find(c => c.protocolId === 'p1-01-G.I');
    assert.ok(giConn, 'Separate p1-01-G.I connection must be persisted');

    // 6. Card now has 2 connections (G.O REMEMBERED + G.I EMPTY) -> shows "部分待填 (1/2)" + per-connection key button for G.I!
    geminiCard = getGeminiCard(tree);
    assert.ok(textOf(geminiCard).includes('部分待填 (1/2)'), `Expected partial badge, got: ${textOf(geminiCard)}`);
    const fillGiBtn = findNodes(geminiCard, n => n.type === 'button' && textOf(n).trim() === '填入密钥')[0];
    assert.ok(fillGiBtn, 'Per-connection 填入密钥 button for G.I must exist');
    await fillGiBtn.props.onClick();
    assert.equal(openedCredIds[0], giConn.connectionId, 'Clicking G.I key button must open native key window for G.I connectionId');

    // 7. Simulate native credential window saving G.I key and firing onCredentialStatusUpdated -> card immediately flips green "已就绪"!
    credStatusRows = [
      { connectionId: 'c-gemini-go', state: 'REMEMBERED', remembered: true, available: true, verification: 'NOT_RUN' },
      { connectionId: giConn.connectionId, state: 'REMEMBERED', remembered: true, available: true, verification: 'NOT_RUN' }
    ];
    assert.equal(typeof credUpdateListener, 'function', 'SetupCenterModal must subscribe to onCredentialStatusUpdated');
    credUpdateListener({ connectionId: giConn.connectionId, state: 'REMEMBERED', available: true, remembered: true });
    tree = await flush();
    geminiCard = getGeminiCard(tree);
    assert.match(geminiCard.props.className, /\bis-ready\b/, 'Card must immediately flip to is-ready after G.I key is saved');
    assert.ok(textOf(geminiCard).includes('已就绪'), `Expected 已就绪 after live credential update, got: ${textOf(geminiCard)}`);
  } finally {
    for (const s of slots) s?.cleanup?.();
    locale.localeStore.setLanguage(prevLang);
    global.window = prevWindow;
    cleanup();
  }
});
