'use strict';
// Regression tests for:
// 1. Stale context.owner closure on cached provider runners leaving ghost "Generating new version"
//    entries on the first node whenever another node submits on the same connection.
// 2. Main-process command/save/import handlers returning raw s.read() without pendingGenerations.
// 3. Renderer commandId.current permanent deadlock (COMMAND_UNCERTAIN / APPLY_FAILED) after a
//    pre-command rejection such as HOST_BUSY where queryCommand returns "not-found".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const Module = require('node:module');
const ts = require('typescript');
const { AsyncLocalStorage } = require('node:async_hooks');
const { PendingGenerations } = require('../desktop/pending-generations.cjs');
const { ApiUiService } = require('../desktop/api-ui-service.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

const loadTs = rel => {
  const file = path.join(ROOT, rel);
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(
    ts.transpileModule(read(rel), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
        target: ts.ScriptTarget.ES2022
      }
    }).outputText,
    file
  );
  return m.exports;
};

const gate = () => {
  let release;
  const promise = new Promise(r => (release = r));
  return { promise, release };
};

function makeGeminiChange() {
  return {
    providers: [{
      providerId: 'P',
      kind: 'ORIGINAL',
      displayName: 'Google Gemini',
      identitySource: 'USER',
      identityVerification: 'USER_DECLARED'
    }],
    connections: [{
      connectionId: 'gemini',
      providerId: 'P',
      displayName: 'Google Gemini 1',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      region: 'UNKNOWN',
      protocolId: 'p1-01-G.I',
      protocolVersion: 'v1beta',
      authType: 'HEADER_KEY',
      credentialRequired: true,
      adaptationStatus: 'UNSUPPORTED'
    }],
    models: [{
      modelId: 'Mgemini',
      catalogProviderId: 'P',
      displayName: 'gemini-3.1-flash-image',
      mediaKind: 'IMAGE',
      canonicalModel: 'gemini-3.1-flash-image',
      canonicalKnowledge: 'DOCUMENTED',
      originProviderId: 'UNKNOWN',
      modelVersion: 'UNKNOWN',
      lifecycle: 'UNKNOWN',
      templateRef: { templateId: 'UNKNOWN', templateRevision: '1', sourceRef: 'USER' }
    }],
    routings: [{
      routingId: 'Rgemini',
      connectionId: 'gemini',
      modelId: 'Mgemini',
      selector: { kind: 'MODEL_ID', wireModelId: 'gemini-3.1-flash-image' },
      operations: { submit: { method: 'POST', path: '/interactions' } },
      adapterBinding: { adapterId: 'UNSUPPORTED', adapterVersion: '1' },
      regionBinding: 'UNKNOWN',
      accountScope: 'UNKNOWN',
      routeVersion: '1',
      verification: { implementation: 'UNSUPPORTED', accountEntitlement: 'UNKNOWN', realGeneration: 'NOT_RUN' }
    }]
  };
}

function buildActualSubmitHarness({ request }) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aicg-v124-pending-')));
  const ui = new ApiUiService(path.join(base, 'ui.json'));
  ui.saveFromUi({ expectedRevision: 0, change: makeGeminiChange() });

  const source = read('desktop/c6-main.cjs');
  const markLine = source.match(/^const markGenerationStarted=.*$/m)?.[0];
  const settleLine = source.match(/^const settlePendingGeneration=.*$/m)?.[0];
  assert.ok(markLine && settleLine, 'c6-main.cjs defines markGenerationStarted and settlePendingGeneration');

  const a = source.indexOf('const hostBusy=');
  const b = source.indexOf('async function body(', a);
  const c = source.indexOf('const handle=');
  const d = source.indexOf('const uiService=', c);
  const e = source.indexOf("handleApiTask('api-ui:preview'");
  const f = source.indexOf('nativeWindows=new', e);
  assert.ok(a > 0 && b > a && c > b && d > c && f > e);

  const pendingGenerations = new PendingGenerations();
  const handlers = new Map();
  const contexts = new Map();
  const ctx = {
    require: Module.createRequire(path.join(ROOT, 'desktop', 'c6-main.cjs')),
    busy: false,
    closePolicy: null,
    workbenchControl: null,
    viewDraft: false,
    uiService: ui,
    pendingGenerations,
    agentCalls: new AsyncLocalStorage(),
    submitOwners: new AsyncLocalStorage(),
    ipcMain: { handle: (n, fn) => handlers.set(n, fn) },
    result: fn => fn,
    error: code => Object.assign(Error(code), { code }),
    uiContext: t => {
      const x = contexts.get(t.nodeId);
      if (!x || t.projectId !== 'P' || t.graphId !== 'G' || t.expectedRevision !== 1) {
        throw Object.assign(Error('REVISION_CONFLICT'), { code: 'REVISION_CONFLICT' });
      }
      return x;
    }
  };
  vm.createContext(ctx);
  vm.runInContext(
    source.slice(a, b) +
      '\n' +
      source.slice(c, d) +
      '\n' +
      markLine +
      '\n' +
      settleLine +
      '\n' +
      source.slice(e, f) +
      '\nglobalThis.markGenerationStarted=markGenerationStarted;',
    ctx,
    { filename: 'actual-c6-pending-owner-extract.cjs' }
  );

  // Mirror c6-main.cjs factory closure pattern where `context` is captured when the cached runner
  // is first constructed (for the first node that touches this connection).
  const { GeminiProvider } = require('../desktop/gemini-provider.cjs');
  const { GeminiAttempt } = require('../desktop/gemini-attempt.cjs');
  const dummyBytes = Buffer.from('synthetic-img');
  ui.geminiFactory = ({ context, key, onUpdate }) =>
    new GeminiAttempt({
      root: path.join(base, 'gemini', key),
      identity: { libraryId: context.owner.libraryId, projectId: context.owner.projectId },
      onUpdate,
      readAsset: async () => ({ bytes: dummyBytes, mime: 'image/png', filename: 'input.png' }),
      inspectAsset: async (_a, s) => ({ mime: s.mime, size: s.bytes.length, sha256: sha(s.bytes), width: 240, height: 240 }),
      authorize: async summary => {
        ctx.markGenerationStarted(context.owner, summary, 'gemini');
        return true;
      },
      provider: new GeminiProvider({
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        credential: async (_phase, cb) => cb('synthetic-key-123456'),
        request
      })
    });

  const graph = { projectId: 'P', graphId: 'G', nodes: [{ id: 'shot-03' }, { id: 'shot-04' }] };
  const target = nodeId => ({ projectId: 'P', graphId: 'G', nodeId, expectedRevision: 1 });
  const setContext = nodeId => {
    const x = {
      owner: { libraryId: 'L', projectId: 'P', graphId: 'G', nodeId, graphRevision: 1 },
      mediaKind: 'IMAGE',
      assets: []
    };
    contexts.set(nodeId, x);
    return x;
  };
  const invoke = (op, req) => handlers.get('api-ui:' + op)(req);
  const cleanup = () => fs.rmSync(base, { recursive: true, force: true });

  return { ui, pendingGenerations, graph, target, setContext, invoke, cleanup };
}

test('cached provider runner tracks pendingGenerations on the active submitted node, never the first node that created the runner', async () => {
  const holdB = gate();
  const enteredB = gate();
  let callIndex = 0;

  const harness = buildActualSubmitHarness({
    request: async () => {
      callIndex++;
      if (callIndex === 2) {
        enteredB.release();
        await holdB.promise;
      }
      return {
        status: 403,
        headers: {},
        body: Buffer.from(JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'synthetic' } }))
      };
    }
  });

  try {
    // 1. Node A ("shot-03") creates the cached runner and finishes.
    harness.setContext('shot-03');
    const previewA = await harness.invoke('preview', {
      target: harness.target('shot-03'),
      routingId: 'Rgemini',
      configRevision: harness.ui.state.revision,
      mode: 'TEXT_TO_IMAGE',
      prompt: 'shot 03 test',
      selectedImages: [],
      overrides: {}
    });
    assert.equal(previewA.ok, true);
    const resA = await harness.invoke('submit', { target: harness.target('shot-03'), previewId: previewA.previewId });
    assert.equal(resA.status, 'FAILED');
    assert.deepEqual(harness.pendingGenerations.forGraph(harness.graph), {}, 'shot-03 cleared after settle');

    // 2. Node B ("shot-04") reuses the SAME cached runner; while in flight, ONLY shot-04 may appear pending.
    harness.setContext('shot-04');
    const previewB = await harness.invoke('preview', {
      target: harness.target('shot-04'),
      routingId: 'Rgemini',
      configRevision: harness.ui.state.revision,
      mode: 'TEXT_TO_IMAGE',
      prompt: 'shot 04 test',
      selectedImages: [],
      overrides: {}
    });
    assert.equal(previewB.ok, true);

    const pendingB = harness.invoke('submit', { target: harness.target('shot-04'), previewId: previewB.previewId });
    await enteredB.promise;

    const mid = harness.pendingGenerations.forGraph(harness.graph);
    assert.equal(mid['shot-03'], undefined, 'first node shot-03 must NEVER receive ghost pending state');
    assert.ok(mid['shot-04'], 'active node shot-04 must be tracked as pending');
    assert.equal(mid['shot-04'].phase, 'submitting');

    holdB.release();
    const resB = await pendingB;
    assert.equal(resB.status, 'FAILED');
    assert.deepEqual(harness.pendingGenerations.forGraph(harness.graph), {}, 'all pending entries cleared after shot-04 settles');
  } finally {
    harness.cleanup();
  }
});

test('concurrent submissions on the same cached provider runner keep each node owner isolated', async () => {
  const holdA = gate();
  const holdB = gate();
  const enteredA = gate();
  const enteredB = gate();
  let n = 0;

  const harness = buildActualSubmitHarness({
    request: async () => {
      const idx = ++n;
      if (idx === 1) {
        enteredA.release();
        await holdA.promise;
      } else {
        enteredB.release();
        await holdB.promise;
      }
      return {
        status: 403,
        headers: {},
        body: Buffer.from(JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }))
      };
    }
  });

  try {
    harness.setContext('shot-03');
    harness.setContext('shot-04');
    const pA = await harness.invoke('preview', {
      target: harness.target('shot-03'),
      routingId: 'Rgemini',
      configRevision: harness.ui.state.revision,
      mode: 'TEXT_TO_IMAGE',
      prompt: 'concurrent A',
      selectedImages: [],
      overrides: {}
    });
    const pB = await harness.invoke('preview', {
      target: harness.target('shot-04'),
      routingId: 'Rgemini',
      configRevision: harness.ui.state.revision,
      mode: 'TEXT_TO_IMAGE',
      prompt: 'concurrent B',
      selectedImages: [],
      overrides: {}
    });

    const subA = harness.invoke('submit', { target: harness.target('shot-03'), previewId: pA.previewId });
    await enteredA.promise;
    const subB = harness.invoke('submit', { target: harness.target('shot-04'), previewId: pB.previewId });
    await enteredB.promise;

    let cur = harness.pendingGenerations.forGraph(harness.graph);
    assert.ok(cur['shot-03'] && cur['shot-04'], 'both concurrent nodes tracked independently');

    holdA.release();
    await subA;
    cur = harness.pendingGenerations.forGraph(harness.graph);
    assert.equal(cur['shot-03'], undefined, 'finished node A cleared');
    assert.ok(cur['shot-04'], 'still-running node B remains tracked');

    holdB.release();
    await subB;
    assert.deepEqual(harness.pendingGenerations.forGraph(harness.graph), {}, 'both cleared after completion');
  } finally {
    harness.cleanup();
  }
});

test('api-ui:recover clears stale pendingGenerations on terminal missing/scope errors while preserving transient conflicts', async () => {
  const harness = buildActualSubmitHarness({
    request: async () => ({ status: 403, headers: {}, body: Buffer.from('{}') })
  });

  try {
    harness.setContext('shot-03');
    harness.pendingGenerations.start({
      projectId: 'P',
      graphId: 'G',
      nodeId: 'shot-03',
      provider: 'gemini',
      phase: 'polling',
      operationId: 'gemini-00000000-0000-4000-8000-000000000001'
    });

    await assert.rejects(
      harness.invoke('recover', {
        target: harness.target('shot-03'),
        operationId: 'gemini-00000000-0000-4000-8000-000000000001'
      }),
      { code: 'GEMINI_OPERATION_MISSING' }
    );
    assert.deepEqual(harness.pendingGenerations.forGraph(harness.graph), {}, 'missing op clears pending entry');

    harness.pendingGenerations.start({
      projectId: 'P',
      graphId: 'G',
      nodeId: 'shot-03',
      provider: 'gemini',
      phase: 'polling',
      operationId: 'gemini-00000000-0000-4000-8000-000000000002'
    });
    await assert.rejects(
      harness.invoke('recover', {
        target: { projectId: 'P', graphId: 'G', nodeId: 'shot-03', expectedRevision: 999 },
        operationId: 'gemini-00000000-0000-4000-8000-000000000002'
      }),
      { code: 'REVISION_CONFLICT' }
    );
    assert.ok(harness.pendingGenerations.forGraph(harness.graph)['shot-03'], 'transient revision conflict preserves pending entry');
  } finally {
    harness.cleanup();
  }
});

test('c6-main.cjs enriches canvas:command / save / confirm-import / workspace:change with providerRead state', () => {
  const src = read('desktop/c6-main.cjs');
  assert.match(src, /const withProviderState=res=>res&&typeof res==='object'&&res\.state\?\{\.\.\.res,state:providerRead\(\)\}:res;/);
  assert.match(src, /handle\('canvas:command',r=>withProviderState\(s\.command\(r\)\),true\)/);
  assert.match(src, /handle\('canvas:save',async r=>\{[^}]*return withProviderState\(await s\.save\(r\)\);\},true\)/);
  assert.match(src, /handle\('canvas:confirm-import',async r=>withProviderState\(await s\.confirm\(r\)\),true\)/);
  assert.match(src, /handle\('workspace:change',async r=>\{[^}]*return withProviderState\(await host\.workspaceCommand\(r\)\);\},true\)/);
});

test('shouldClearCommandIdAfterRejection clears pre-command not-found rejections without clearing unknown query failures', () => {
  const { shouldClearCommandIdAfterRejection, mergePendingGenerations } = loadTs('src-v2/command-guard.ts');

  assert.equal(shouldClearCommandIdAfterRejection('applied'), true);
  assert.equal(shouldClearCommandIdAfterRejection('rejected'), true);
  assert.equal(shouldClearCommandIdAfterRejection('not-found'), true, 'HOST_BUSY / pre-command rejection must not deadlock session');
  assert.equal(shouldClearCommandIdAfterRejection('unknown'), false, 'queryCommand failure keeps reconciliation guard');
  assert.equal(shouldClearCommandIdAfterRejection(undefined), false);

  const prev = {
    graph: { projectId: 'p1', graphId: 'g1', revision: 1 },
    pendingGenerations: { n1: { startedAt: 1000, phase: 'polling' } }
  };
  assert.deepEqual(
    mergePendingGenerations({ graph: { projectId: 'p1', graphId: 'g1', revision: 2 } }, prev).pendingGenerations,
    prev.pendingGenerations,
    'omitted pendingGenerations preserves same-scope entries'
  );
  assert.deepEqual(
    mergePendingGenerations({ graph: { projectId: 'p1', graphId: 'g1', revision: 2 }, pendingGenerations: {} }, prev).pendingGenerations,
    {},
    'explicit empty pendingGenerations clears old entries'
  );
  assert.deepEqual(
    mergePendingGenerations({ contextChanged: true, graph: { projectId: 'p2', graphId: 'g2', revision: 1 } }, prev).pendingGenerations,
    {},
    'project switch never carries over previous pendingGenerations'
  );

  // Verify both v2 and legacy renderers clear commandId on contextChanged and pre-command not-found rejections
  const appV2 = read('src-v2/App.tsx');
  assert.match(appV2, /shouldClearCommandIdAfterRejection\(old\.status\)/);
  assert.match(appV2, /if \(s\.contextChanged\) \{[\s\S]*?commandId\.current = null;/);

  const mainV1 = read('src/main.tsx');
  assert.match(mainV1, /\['applied','rejected','not-found'\]\.includes\(old\.status\)\)commandId\.current=null/);
  assert.match(mainV1, /if\(s\.contextChanged\)\{[^}]*commandId\.current=null;/);
});
