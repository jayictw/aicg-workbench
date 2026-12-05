'use strict';
// V1.2.2 Phase 2.3: main-process pending-generation tracking + canvas shimmer skeleton & elapsed timer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const load = (rel, mocks = {}) => {
  const file = path.join(ROOT, rel);
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  const orig = m.require.bind(m);
  m.require = name => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.endsWith('.css')) return {};
    const resolved = name.startsWith('.') && ['.tsx', '.ts'].map(ext => path.resolve(path.dirname(file), name) + ext).find(p => fs.existsSync(p));
    return resolved ? load(path.relative(ROOT, resolved), mocks) : orig(name);
  };
  m._compile(
    ts.transpileModule(read(rel), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 }
    }).outputText,
    file
  );
  return m.exports;
};

const collectText = (tree, out = []) => {
  if (typeof tree === 'string' || typeof tree === 'number') out.push(String(tree));
  else if (tree && typeof tree === 'object') {
    if (typeof tree.type === 'function') collectText(tree.type(tree.props), out);
    else for (const c of (tree.props?.children ?? []).flat(Infinity)) collectText(c, out);
  }
  return out;
};

const find = (tree, pred) => {
  if (!tree || typeof tree !== 'object') return null;
  if (pred(tree)) return tree;
  if (typeof tree.type === 'function') return find(tree.type(tree.props), pred);
  for (const c of (tree.props?.children ?? []).flat(Infinity)) {
    const hit = find(c, pred);
    if (hit) return hit;
  }
  return null;
};

test('PendingGenerations isolates by project/graph, guards stale operationIds, and prunes expired or deleted nodes', () => {
  const { PendingGenerations } = require('../desktop/pending-generations.cjs');
  let clock = 10_000;
  let changes = 0;
  const pg = new PendingGenerations({ onChange: () => changes++, ttlMs: 5_000, now: () => clock });

  pg.start({ projectId: 'p1', graphId: 'g1', nodeId: 'n1', provider: 'gemini', modelName: 'Nano Banana 2.1', origin: 'agent' });
  assert.equal(changes, 1);

  const g1 = { projectId: 'p1', graphId: 'g1', nodes: [{ id: 'n1' }, { id: 'n2' }] };
  const g2 = { projectId: 'p2', graphId: 'g2', nodes: [{ id: 'n1' }] };
  assert.equal(pg.forGraph(g1).n1.startedAt, 10_000);
  assert.equal(pg.forGraph(g1).n1.origin, 'agent');
  assert.deepEqual(pg.forGraph(g2), {}, 'other project must never see p1 pending generation');

  clock = 12_000;
  pg.update({ projectId: 'p1', graphId: 'g1', nodeId: 'n1', phase: 'polling', operationId: 'op-new', startedAt: 11_000 });
  assert.equal(pg.forGraph(g1).n1.phase, 'polling');
  assert.equal(pg.forGraph(g1).n1.startedAt, 10_000, 'keeps earliest startedAt');
  assert.equal(pg.forGraph(g1).n1.operationId, 'op-new');

  // Stale operationId finish must not clobber newer active operation
  assert.equal(pg.finish({ projectId: 'p1', graphId: 'g1', nodeId: 'n1', operationId: 'op-old' }), false);
  assert.ok(pg.forGraph(g1).n1, 'active op remains intact');

  // Deleted node is omitted from forGraph
  assert.deepEqual(pg.forGraph({ projectId: 'p1', graphId: 'g1', nodes: [{ id: 'n2' }] }), {});

  // Matching operationId clears it
  assert.equal(pg.finish({ projectId: 'p1', graphId: 'g1', nodeId: 'n1', operationId: 'op-new' }), true);
  assert.deepEqual(pg.forGraph(g1), {});

  // TTL expiry cleans up orphaned entries
  pg.start({ projectId: 'p1', graphId: 'g1', nodeId: 'n2', provider: 'kling' });
  clock += 6_000;
  assert.deepEqual(pg.forGraph(g1), {}, 'expired entry pruned');
});

test('resolveActiveGeneration and formatElapsed handle generic providers, BytePlus runs, and edge cases', () => {
  const { resolveActiveGeneration, formatElapsed, generationPhaseToken } = load('src-v2/generation-progress.ts');
  assert.equal(resolveActiveGeneration(null, null, 5000), null);
  assert.equal(resolveActiveGeneration({ state: 'succeeded', createdAt: '2026-12-04T00:00:00Z' }, null, 5000), null);

  const bp = resolveActiveGeneration({ state: 'running', createdAt: '2026-12-04T00:00:00.000Z', mode: 'byteplus-video' }, null, Date.parse('2026-12-04T00:00:18.000Z'));
  assert.equal(bp.provider, 'byteplus');
  assert.equal(formatElapsed(bp.startedAt, Date.parse('2026-12-04T00:00:18.000Z')), '18s');
  assert.equal(formatElapsed(0, 65_000), '1m 05s');
  assert.equal(formatElapsed(10_000, 5_000), '0s');

  const gen = resolveActiveGeneration(null, { startedAt: 1000, phase: 'downloading', provider: 'kling', modelName: 'Kling 3.0', origin: 'agent', operationId: 'kling-1' });
  assert.equal(gen.phase, 'downloading');
  assert.equal(gen.origin, 'agent');
  assert.equal(generationPhaseToken('submitting', false), 'generating');
  assert.equal(generationPhaseToken('submitting', true), 'regenerating');
  assert.equal(generationPhaseToken('polling', false), 'polling');
  assert.equal(generationPhaseToken('downloading', true), 'downloading');
});

test('CanvasNodeCard renders shimmer skeleton and live timer in English with zero CJK chrome leakage', async () => {
  const locale = await import(pathToFileURL(path.join(ROOT, 'shared/ui-locale.mjs')).href);
  const core = await import(pathToFileURL(path.join(ROOT, 'shared/core.mjs')).href);
  const canvasDrag = await import(pathToFileURL(path.join(ROOT, 'shared/canvas-drag.mjs')).href);
  const genLabel = await import(pathToFileURL(path.join(ROOT, 'shared/generation-label.mjs')).href);
  const v2v = await import(pathToFileURL(path.join(ROOT, 'shared/v2v-compatibility.mjs')).href);

  const timers = [];
  const realInterval = global.setInterval, realClear = global.clearInterval, realNow = Date.now;
  global.setInterval = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  global.clearInterval = () => {};
  Date.now = () => 118_000;

  let cursor = 0;
  const slots = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    Fragment: 'fragment',
    memo: c => c,
    useState: v => {
      const i = cursor++;
      if (!slots[i]) slots[i] = { value: typeof v === 'function' ? v() : v };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }];
    },
    useEffect: () => {}
  };
  const icons = new Proxy({}, { get: (_t, k) => String(k) });
  const prevLang = locale.localeStore.getSnapshot();
  try {
    locale.localeStore.setLanguage('en');
    const { CanvasNodeCard } = load('src-v2/components/CanvasNodeCard.tsx', {
      react,
      'lucide-react': icons,
      '@xyflow/react': { Handle: 'handle', Position: { Left: 'left', Right: 'right' } },
      '../../shared/ui-locale.mjs': locale,
      '../../shared/canvas-drag.mjs': canvasDrag,
      '../../shared/generation-label.mjs': genLabel,
      '../../shared/core.mjs': core,
      '../../shared/v2v-compatibility.mjs': v2v,
      '../../src/CardVideo': { CardVideo: 'video' },
      '../../src/CompositionNode': { CompositionNode: 'comp' },
      '../../src/VideoProgress': { VideoProgress: 'vp' },
      '../api': { modeLabel: s => s, roleLabel: s => s }
    });

    const baseGraph = { results: {}, mediaVersions: {}, runs: {}, reviews: {}, edges: [] };
    const node = { id: 'n1', kind: 'generate.video', humanCode: 'V-01', label: 'Orbit Shot', ports: [], dependencyIssues: [], payload: {} };

    // 1. Empty card while generating
    cursor = 0; slots.length = 0;
    const emptyTree = CanvasNodeCard({
      selected: false,
      data: {
        node,
        graph: baseGraph,
        pendingGeneration: { startedAt: 100_000, phase: 'polling', provider: 'kling', modelName: 'Kling 3.0', origin: 'agent' }
      }
    });
    assert.match(emptyTree.props.className, /is-generating/);
    assert.ok(find(emptyTree, x => typeof x.props?.className === 'string' && x.props.className.includes('v2-node-skeleton')), 'renders shimmer skeleton');
    const txt = collectText(emptyTree).join(' ');
    assert.match(txt, /Rendering in cloud/);
    assert.match(txt, /18s/);
    assert.match(txt, /Triggered by AI Assistant/);
    assert.ok(!/[\u4e00-\u9fff]/.test(txt), 'zero CJK leakage in English mode: ' + txt);

    // 2. Existing v1 media while generating v2
    cursor = 0; slots.length = 0;
    const mediaGraph = {
      results: { r1: { id: 'r1', producerNodeId: 'n1', mediaVersionId: 'm1' } },
      mediaVersions: { m1: { id: 'm1', type: 'image' } },
      runs: {},
      reviews: {}
    };
    const regenTree = CanvasNodeCard({
      selected: false,
      data: {
        node: { ...node, payload: { previewResultId: 'r1' } },
        graph: mediaGraph,
        pendingGeneration: { startedAt: 100_000, phase: 'submitting', provider: 'gemini', modelName: 'Nano Banana 2.1', origin: 'user' }
      }
    });
    assert.ok(find(regenTree, x => typeof x.props?.className === 'string' && x.props.className.includes('v2-node-gen-overlay')), 'renders regenerating overlay');
    const regenTxt = collectText(regenTree).join(' ');
    assert.match(regenTxt, /Generating new version/);
    assert.match(regenTxt, /18s/);
    assert.ok(!/[\u4e00-\u9fff]/.test(regenTxt));
  } finally {
    locale.localeStore.setLanguage(prevLang);
    global.setInterval = realInterval;
    global.clearInterval = realClear;
    Date.now = realNow;
  }
});

test('shimmer skeleton and breathing border styles are defined for both dark and light themes with reduced-motion guard', () => {
  const css = read('src-v2/styles/theme-v2.css');
  const dark = css.slice(css.indexOf(':root,'), css.indexOf(':root[data-theme="light"]'));
  const light = css.slice(css.indexOf(':root[data-theme="light"]'), css.indexOf('*, *::before'));
  for (const v of ['--v2-shimmer-base', '--v2-shimmer-highlight', '--v2-gen-glow', '--v2-gen-overlay']) {
    assert.ok(dark.includes(v + ':'), 'dark theme defines ' + v);
    assert.ok(light.includes(v + ':'), 'light theme defines ' + v);
  }
  assert.match(css, /\.v2-node\.is-generating \{[\s\S]*?v2-gen-breathe/);
  assert.match(css, /\.v2-node-skeleton::before \{[\s\S]*?v2-shimmer/);
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*?\.v2-node\.is-generating,\s*\.v2-node-skeleton::before/);
});
