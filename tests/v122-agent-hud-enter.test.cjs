'use strict';
// V1.2.2 Phase 2.2: top-bar Agent activity HUD + staggered entrance for batched nodes/edges.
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

const find = (tree, pred) => {
  if (!tree || typeof tree !== 'object') return null;
  if (pred(tree)) return tree;
  for (const c of (tree.props?.children ?? []).flat(Infinity)) {
    const hit = find(c, pred);
    if (hit) return hit;
  }
  return null;
};
const texts = (tree, out = []) => {
  if (typeof tree === 'string' || typeof tree === 'number') out.push(String(tree));
  else if (tree && typeof tree === 'object') for (const c of (tree.props?.children ?? []).flat(Infinity)) texts(c, out);
  return out;
};

test('diffAgentOperations seeds silently, then reports only new or newly rejected operations', () => {
  const { diffAgentOperations, latestAgentActivity, shortSummary } = load('src-v2/agent-activity.ts');
  const seed = diffAgentOperations(null, [{ requestId: 'r1', kind: 'execute', summary: 'old' }]);
  assert.deepEqual(seed.fresh, [], 'opening a project never replays history');

  const ops = [
    { requestId: 'r1', kind: 'execute', summary: 'old' },
    { requestId: 'r2', kind: 'execute', summary: 'Create 6 shot nodes' },
    { requestId: 'r3', kind: 'execute', summary: 'Wire first/last frames' }
  ];
  const step = diffAgentOperations(seed.seen, ops);
  assert.deepEqual(step.fresh.map(o => o.requestId), ['r2', 'r3']);
  const act = latestAgentActivity(step.fresh);
  assert.deepEqual(act, { key: 'r3', kind: 'execute', summary: 'Wire first/last frames', rejected: false, count: 2 });

  const again = diffAgentOperations(step.seen, ops);
  assert.deepEqual(again.fresh, [], 'polling the same status is idempotent');

  const rej = diffAgentOperations(again.seen, [...ops, { requestId: 'r3', kind: 'execute', rejected: true }]);
  assert.equal(latestAgentActivity(rej.fresh).rejected, true);
  assert.equal(latestAgentActivity([{ requestId: 'u', kind: 'undo' }]).kind, 'undo');
  assert.equal(latestAgentActivity([{ requestId: 'm', kind: 'merge' }]).kind, 'merge');
  assert.equal(latestAgentActivity([{ requestId: 'x', kind: 'library' }]).kind, 'execute');
  assert.equal(latestAgentActivity([]), null);
  assert.deepEqual(diffAgentOperations(null, 'bad').fresh, []);

  assert.equal(shortSummary('短'), '短');
  const long = shortSummary('把这三个影片任务的提示词整理成统一风格保留原素材与模型先不要生成并且检查连线是否正确', 12);
  assert.equal(Array.from(long).length, 12);
  assert.ok(long.endsWith('…'));
});

test('planEntrance staggers batched nodes and edges but never animates first load, graph switch or single drops', () => {
  const { planEntrance, createEnterRegistry, registerEntrance, enterStep, enterClass, ENTER_HOLD_MS } = load('src-v2/canvas-enter.ts');
  const g = (nodes, edges, graphId = 'g1') => ({
    projectId: 'p1',
    graphId,
    nodes: nodes.map(id => ({ id })),
    edges: edges.map(([id, s, t]) => ({ id, source: { nodeId: s }, target: { nodeId: t } }))
  });
  const prev = g(['a'], []);

  assert.equal(planEntrance(null, prev).nodes.size, 0, 'first load');
  assert.equal(planEntrance(prev, g(['a', 'b', 'c'], [], 'g2')).nodes.size, 0, 'graph switch');
  assert.equal(planEntrance(prev, g(['a', 'b'], [])).nodes.size, 0, 'single new node');

  const plan = planEntrance(prev, g(['a', 'b', 'c', 'd'], [['e1', 'b', 'c'], ['e2', 'a', 'b'], ['e3', 'c', 'd']]));
  assert.deepEqual([...plan.nodes], [['b', 0], ['c', 1], ['d', 2]]);
  assert.deepEqual([...plan.edges], [['e1', 2], ['e2', 1], ['e3', 3]]);

  const many = planEntrance(prev, g(['a', ...Array.from({ length: 12 }, (_, i) => 'n' + i)], []));
  assert.equal(many.nodes.get('n11'), 8, 'delay is capped');

  const twoEdges = planEntrance(g(['a', 'b'], []), g(['a', 'b'], [['x', 'a', 'b'], ['y', 'b', 'a']]));
  assert.deepEqual([...twoEdges.edges], [['x', 0], ['y', 0]], 'edges between existing nodes enter immediately');

  const reg = createEnterRegistry();
  registerEntrance(reg, plan, 1000);
  assert.equal(enterStep(reg.nodes, 'c', 1000), 1);
  assert.equal(enterClass(enterStep(reg.nodes, 'c', 1000)), 'v2-enter v2-enter-1');
  assert.equal(enterStep(reg.nodes, 'a', 1000), -1);
  assert.equal(enterClass(-1), undefined);
  assert.equal(enterStep(reg.nodes, 'c', 1000 + ENTER_HOLD_MS), -1, 'expires');
  registerEntrance(reg, planEntrance(null, null), 1000 + ENTER_HOLD_MS + 1);
  assert.equal(reg.nodes.size + reg.edges.size, 0, 'expired entries are pruned');
});

test('App applies entrance classes to nodes and edges from the previous snapshot only', () => {
  const app = read('src-v2/App.tsx');
  assert.match(app, /from '\.\/canvas-enter'/);
  assert.match(app, /const previousGraph = current\.current\?\.graph \?\? null;/);
  assert.match(app, /s\.contextChanged \? planEntrance\(null, null\) : planEntrance\(previousGraph, s\.graph\)/);
  assert.match(app, /className: enterClass\(enterStep\(enterRef\.current\.nodes, n\.id, enterNow\)\)/);
  assert.match(app, /const enter = enterStep\(enterRef\.current\.edges, e\.id, Date\.now\(\)\);/);
  const css = read('src-v2/styles/theme-v2.css');
  assert.match(css, /\.react-flow__node\.v2-enter \.v2-node \{ animation: v2-node-in [^}]*backwards; \}/);
  assert.match(css, /\.v2-enter\.v2-enter-8, \.react-flow__node\.v2-enter-8 \.v2-node \{ animation-delay: 960ms; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.react-flow__node\.v2-enter \.v2-node/);
});

test('TopBar shows a bilingual Agent activity HUD for new MCP writes and stays scoped to the open graph', async () => {
  const locale = await import(pathToFileURL(path.join(ROOT, 'shared/ui-locale.mjs')).href);
  const connState = await import(pathToFileURL(path.join(ROOT, 'shared/connection-state.mjs')).href);
  const { messages } = await import(pathToFileURL(path.join(ROOT, 'shared/ui-messages.mjs')).href);
  for (const k of ['AI 助手 · 修改画布', 'AI 助手 · 撤销修改', 'AI 助手 · 拼接成片', 'AI 助手 · 操作未通过', '{count} 步']) {
    assert.ok(messages[k]?.['zh-CN'] && messages[k]?.en && !/[\u4e00-\u9fff]/.test(messages[k].en), 'catalog entry ' + k);
  }

  let cursor = 0, slots = [], effects = [], timers = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    Fragment: 'fragment',
    useRef: v => { const i = cursor++; return slots[i] ?? (slots[i] = { current: v }); },
    useState: v => {
      const i = cursor++;
      if (!slots[i]) slots[i] = { value: typeof v === 'function' ? v() : v };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }];
    },
    useEffect: (fn, deps) => {
      const i = cursor++, old = slots[i];
      if (!old || !deps || deps.some((x, idx) => !Object.is(x, old.deps[idx]))) {
        slots[i] = { deps, cleanup: old?.cleanup };
        effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = fn(); });
      }
    }
  };
  let status = { target: { projectId: 'p1', graphId: 'g1' }, recentOperations: [{ requestId: 'old', kind: 'execute', summary: 'before' }] };
  let changeCb = null;
  const api = {
    windowChrome: { nativeControls: false },
    agentStatus: async () => ({ ok: true, value: status }),
    libraryPersistenceStatus: async () => ({ ok: true, value: { pending: null } }),
    onAgentChange: cb => { changeCb = cb; return () => {}; }
  };
  const realSetTimeout = global.setTimeout, realClear = global.clearTimeout, realInterval = global.setInterval, realClearInterval = global.clearInterval;
  global.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  global.clearTimeout = () => {};
  global.setInterval = () => 1;
  global.clearInterval = () => {};
  const prevLang = locale.localeStore.getSnapshot();
  try {
    const { TopBar } = load('src-v2/components/TopBar.tsx', {
      react, 'lucide-react': new Proxy({}, { get: (_t, k) => String(k) }),
      '../../shared/ui-locale.mjs': locale, '../../shared/connection-state.mjs': connState, '../api': { api }
    });
    const props = {
      graph: { projectId: 'p1', graphId: 'g1', name: 'G' }, workspace: { projects: [] }, dirty: false, busy: false, theme: 'dark',
      onHome() {}, onSwitchProject() {}, onSave() {}, onToggleTheme() {}, onOpenSettings() {}, onOpenAgent() {}, onExit() {}
    };
    const render = () => { cursor = 0; effects = []; const t = TopBar(props); for (const f of effects) f(); return t; };
    const flush = () => new Promise(r => realSetTimeout(r, 0));

    locale.localeStore.setLanguage('en');
    render();
    await flush();
    let tree = render();
    assert.equal(find(tree, n => n.props?.className?.startsWith?.('v2-agent-activity')), null, 'history is not replayed');

    status = { ...status, recentOperations: [...status.recentOperations, { requestId: 'n1', kind: 'execute', summary: 'Create 6 shots' }, { requestId: 'n2', kind: 'execute', summary: 'Wire frames' }] };
    assert.equal(typeof changeCb, 'function', 'subscribes to c3:changed pings');
    changeCb();
    await flush();
    tree = render();
    const hud = find(tree, n => typeof n.props?.className === 'string' && n.props.className.startsWith('v2-agent-activity'));
    assert.ok(hud, 'HUD visible');
    const hudText = texts(hud).join(' ');
    assert.match(hudText, /AI Assistant · Edited canvas/);
    assert.match(hudText, /Wire frames/);
    assert.match(hudText, /2 steps/);
    assert.equal(hud.props.role, 'status');
    assert.ok(!/[\u4e00-\u9fff]/.test(hudText), 'no CJK chrome in English mode');
    const pill = find(tree, n => typeof n.props?.className === 'string' && n.props.className.startsWith('v2-agent-pill'));
    assert.match(pill.props.className, /is-active/);
    assert.ok(timers.some(t => t.ms === 6000), 'auto-dismiss timer armed');

    timers.find(t => t.ms === 6000).fn();
    tree = render();
    assert.equal(find(tree, n => typeof n.props?.className === 'string' && n.props.className.startsWith('v2-agent-activity')), null, 'dismissed');

    status = { target: { projectId: 'p1', graphId: 'OTHER' }, recentOperations: [{ requestId: 'z', kind: 'execute', summary: 'elsewhere' }] };
    changeCb();
    await flush();
    tree = render();
    assert.equal(find(tree, n => typeof n.props?.className === 'string' && n.props.className.startsWith('v2-agent-activity')), null, 'other graph ignored');
  } finally {
    locale.localeStore.setLanguage(prevLang);
    global.setTimeout = realSetTimeout; global.clearTimeout = realClear; global.setInterval = realInterval; global.clearInterval = realClearInterval;
  }
});
