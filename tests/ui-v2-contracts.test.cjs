'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('UI v2 entry points cleanly to src-v2 while preserving legacy src/ intact', () => {
  const html = read('index.html');
  assert.match(html, /src="\/src-v2\/main\.tsx"/);
  assert.ok(fs.existsSync(path.join(ROOT, 'src/main.tsx')));
  assert.ok(fs.existsSync(path.join(ROOT, 'src-v2/main.tsx')));
});

test('UI v2 preserves all Electron preload trusted-gesture attributes and MCP context bridges', () => {
  const app = read('src-v2/App.tsx');
  const agentHub = read('src-v2/components/AgentHubModal.tsx');
  const home = read('src-v2/components/HomeView.tsx');

  // Preload drop zone & trusted-click attributes
  assert.match(app, /className="flow-container"/);
  assert.match(app, /data-video-lock-recover="true"/);
  assert.match(agentHub, /data-c3-confirm-preview="true"/);
  assert.match(agentHub, /data-library-confirm="approve"/);
  assert.match(agentHub, /data-library-confirm="cancel"/);

  // MCP navigation & app/canvas context reporting
  assert.match(app, /api\.onWorkbenchNavigation/);
  assert.match(app, /api\.appContextReport/);
  assert.match(app, /api\s*\.contextReport/);
  assert.match(home, /className="v2-shell workbench-home"/);
  assert.match(home, /name="projectName"/);
});

test('UI v2 supports Theme A (dark LibTV) + Theme B (light Lovart) one-click switching', () => {
  const css = read('src-v2/styles/theme-v2.css');
  const app = read('src-v2/App.tsx');
  const topbar = read('src-v2/components/TopBar.tsx');
  const setup = read('src-v2/components/SetupCenterModal.tsx');

  assert.match(css, /:root\[data-theme="dark"\]/);
  assert.match(css, /:root\[data-theme="light"\]/);
  assert.match(app, /api\.uiTheme\?\.\(\{\s*theme\s*\}\)/);
  assert.match(topbar, /onToggleTheme/);
  assert.match(setup, /LibTV/);
  assert.match(setup, /Lovart/);
});

test('UI v2 LibTvDock preserves canvas wiring auto-sync, anti-mischarge warning, and safe preview -> submit flow', () => {
  const dock = read('src-v2/components/LibTvDock.tsx');
  const card = read('src-v2/components/CanvasNodeCard.tsx');

  assert.match(dock, /providerSelectionFromGraph/);
  assert.match(dock, /v2-dock-warning/);
  assert.match(dock, /api\.apiUiPreview/);
  assert.match(dock, /api\.apiUiSubmit/);
  assert.match(dock, /v2-dur-group/);
  assert.match(dock, /v2-ref-thumb/);
  assert.doesNotMatch(card, /<TaskSettings\b/);
});

test('UI v2 3D Studio resets draft state synchronously on close and uses dual-theme v2 UI', () => {
  const app = read('src-v2/App.tsx');
  const studio = read('src-v2/components/StudioModalV2.tsx');
  const css = read('src-v2/styles/studio-v2.css');

  assert.match(app, /<StudioModalV2\b/);
  assert.match(app, /setStudioHasDraft\(false\)/);
  assert.match(app, /disabled=\{localBusy \|\| studioHasDraft/);
  assert.match(studio, /StageEngine/);
  assert.match(studio, /StudioPoseControls/);
  assert.match(studio, /v2-studio-tabs/);
  assert.match(css, /\.v2-studio-shell/);
});

test('UI v2 uses a single unified draggable titlebar matching Electron titleBarOverlay', () => {
  const main = read('src-v2/main.tsx');
  const css = read('src-v2/styles/theme-v2.css');
  const studioCss = read('src-v2/styles/studio-v2.css');

  assert.doesNotMatch(main, /<DesktopFrame\b/);
  assert.match(main, /dataset\.nativeControls/);
  assert.match(css, /--v2-chrome:\s*#18181b/);
  assert.match(css, /--v2-chrome:\s*#f4f4f5/);
  assert.match(css, /\.v2-topbar\.has-native-controls[\s\S]*padding-right:\s*146px/);
  assert.match(css, /-webkit-app-region:\s*drag/);
  assert.match(css, /:root\[data-native-controls="1"\]\s+\.v2-overlay/);
  assert.match(studioCss, /:root\[data-native-controls="1"\]\s+\.v2-studio-backdrop/);
});

test('UI v2 unchanged click-drag finish preserves click selection without stale reapply', async () => {
  const app = read('src-v2/App.tsx');
  assert.match(app, /if \(result\.status === 'unchanged'\) \{[\s\S]*?return;\s*\}/);
  assert.match(app, /selectionRef\.current = value/);
  assert.match(app, /old\?\.measured \? \{ measured: old\.measured \}/);

  // Verify the actual commitCanvasMove unchanged branch does not call applyRef on <=1px click
  const vm = require('node:vm');
  const ts = require('typescript');
  const M = await import(require('node:url').pathToFileURL(path.join(ROOT, 'shared/canvas-drag.mjs')).href);
  const startIdx = app.indexOf('const commitCanvasMove =');
  const endIdx = app.indexOf('const onCanvasDragStart =', startIdx);
  assert.ok(startIdx > 0 && endIdx > startIdx);
  const snippet = app.slice(startIdx, endIdx).replace(/:\s*Any\b/g, ': any');
  const js = ts.transpileModule(snippet + '\nglobalThis.callCommit = commitCanvasMove;', {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText;

  const s = {
    libraryId: 'lib-1',
    rootLabel: 'root',
    copyId: 'copy-1',
    graph: {
      projectId: 'p1',
      graphId: 'g1',
      revision: 1,
      nodes: [{ id: 'node-1', position: { x: 100, y: 120 } }]
    }
  };
  for (const dx of [0, 0.5]) {
    const liveData = { keep: true };
    let nodes = [{ id: 'node-1', selected: true, dragging: true, position: { x: 100 + dx, y: 120 }, data: liveData }];
    let applies = 0;
    let clears = 0;
    let writes = 0;
    const ctx = {
      current: { current: s },
      canvasDrag: { current: null },
      positionDraft: { current: false },
      moveBarrier: { current: { run: () => Promise.resolve() } },
      finishCanvasDrag: M.finishCanvasDrag,
      projectCanvasDrag: M.projectCanvasDrag,
      clearCanvasDrag: () => { clears++; },
      syncDraftFlag: () => {},
      notify: () => {},
      setNodes: fn => { nodes = fn(nodes); },
      applyRef: { current: () => { applies++; nodes = nodes.map(n => ({ ...n, selected: false })); } },
      command: () => { writes++; return Promise.resolve(null); }
    };
    vm.runInNewContext(js, ctx);
    const session = M.beginCanvasDrag(s, s.graph.nodes, { clientX: 200, clientY: 200 });
    ctx.callCommit(session, nodes, { clientX: 200 + dx, clientY: 200 });
    assert.equal(applies, 0, 'click must not trigger stale applyRef');
    assert.equal(nodes[0].selected, true, 'click selection must remain selected');
    assert.equal(nodes[0].data, liveData, 'click must preserve live node data');
    assert.equal(nodes[0].dragging, false);
    assert.equal(writes, 0);
    assert.equal(clears, 1);
  }
});

test('UI v2 LibTvDock reference removal disconnects canvas edges and relation.remove trims providerInputSelection', async () => {
  const dock = read('src-v2/components/LibTvDock.tsx');
  assert.match(dock, /findWiredEdgesForRef/);
  assert.match(dock, /type:\s*'relation\.remove'/);
  assert.match(dock, /type:\s*'edge\.connect'/);
  assert.match(dock, /removedWiredIds/);

  const c = await import(require('node:url').pathToFileURL(path.join(ROOT, 'shared/core.mjs')).href);
  const crypto = require('node:crypto');
  let i = 0;
  const uid = p => p + '-' + (++i);
  const hash = x => crypto.createHash('sha256').update(x).digest('hex');
  const g0 = c.emptyGraph(uid);
  const asset = c.newNode('asset.image', '素材01', { x: 0, y: 0 }, uid);
  const assetId = uid('asset');
  const mid = uid('media');
  const sha = 'b'.repeat(64);
  asset.payload = { assetId, mediaVersionId: mid };
  const task = c.newNode('generate.video', '分镜02', { x: 320, y: 0 }, uid);
  g0.nodes.push(asset, task);
  g0.mediaVersions[mid] = { assetId, type: 'image', mime: 'image/png', ext: '.png', size: 100, sha256: sha, width: 640, height: 640, codec: 'png' };
  c.assignCodes(g0);

  const srcPort = asset.ports.find(p => p.direction === 'out' && p.type === 'image');
  const refPort = task.ports.find(p => p.direction === 'in' && p.key === 'reference');
  const connected = c.mutate(g0, {
    type: 'edge.connect',
    sourceNodeId: asset.id,
    sourcePortId: srcPort.id,
    targetNodeId: task.id,
    targetPortId: refPort.id,
    role: 'reference',
    inputOrder: 0
  }, { uid, hash });
  const edgeId = connected.created[0];
  const saved = c.mutate(connected.graph, {
    type: 'provider.selection.set',
    nodeId: task.id,
    selection: {
      version: 1,
      mode: 'MULTI_REFERENCE',
      selections: [{ assetNodeId: asset.id, mediaVersionId: mid, contentSha256: sha, role: 'REFERENCE', sequenceIndex: 0 }],
      parameters: { duration: 5 },
      defaults: {}
    }
  }, { uid, hash }).graph;
  const removed = c.mutate(saved, {
    type: 'relation.remove',
    edgeId,
    targetNodeId: task.id
  }, { uid, hash }).graph;

  assert.equal(removed.edges.length, 0);
  assert.equal(removed.nodes.find(n => n.id === task.id).payload.providerInputSelection.selections.length, 0);
});

test('Runway I2V includes 672:1584 vertical ultrawide and LibTvDock supports free-form ratio and tier resolution', () => {
  const runway = require('../desktop/runway-provider.cjs');
  assert.deepEqual(runway.reference('gen4.5', 'TEXT_TO_VIDEO').parameters.ratio.enum, ['1280:720', '720:1280']);
  assert.ok(runway.reference('gen4.5', 'FIRST_FRAME').parameters.ratio.enum.includes('672:1584'));
  assert.ok(runway.reference('gen4_turbo', 'FIRST_FRAME').parameters.ratio.enum.includes('672:1584'));

  const dock = read('src-v2/components/LibTvDock.tsx');
  assert.match(dock, /FREE_RATIO_PRESETS/);
  assert.match(dock, /672:1584/);
  assert.match(dock, /image_size/);
  assert.match(dock, /audioLockedOnly/);
});

test('UI v2 has zero untranslated bare CJK strings and every ui() key has valid zh-CN/en catalog entries', async () => {
  const ts = require('typescript');
  const { pathToFileURL } = require('node:url');
  const { messages } = await import(pathToFileURL(path.join(ROOT, 'shared/ui-messages.mjs')).href);
  const CJK = /[\u4e00-\u9fff]/;

  const walk = dir =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(ent => {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) return walk(full);
      return /\.(ts|tsx)$/.test(ent.name) ? [full] : [];
    });

  const allKeys = new Set();
  const bareCjk = [];

  for (const file of walk(path.join(ROOT, 'src-v2'))) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const sf = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    const isInsideTable = node => {
      let cur = node.parent;
      while (cur) {
        if (ts.isVariableDeclaration(cur) && ts.isIdentifier(cur.name)) {
          if (['MODE_LABELS', 'ROLE_LABELS_ZH', 'ENGINE_CARDS', 'RATIO_FRIENDLY_LABELS', 'cameraPresets', 'backdropSwatches', 'labelKey'].includes(cur.name.text)) {
            return true;
          }
        }
        if (ts.isCallExpression(cur) && ts.isIdentifier(cur.expression) && cur.expression.text === 'setError') {
          return true;
        }
        if (
          ts.isPropertyAssignment(cur) &&
          ts.isIdentifier(cur.name) &&
          cur.name.text === 'label' &&
          ts.isObjectLiteralExpression(cur.parent) &&
          cur.parent.properties.some(
            p => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'id' && /person|box|cylinder/.test(p.initializer.getText(sf))
          )
        ) {
          return true;
        }
        if (ts.isArrayLiteralExpression(cur) && cur.elements.length === 2 && /left\.current|right\.current/.test(cur.elements[0].getText(sf))) {
          return true;
        }
        cur = cur.parent;
      }
      return false;
    };
    const isUiKeyArg = node => {
      let cur = node;
      while (cur.parent) {
        const p = cur.parent;
        if (ts.isCallExpression(p)) {
          const fn = p.expression.getText(sf);
          if (fn === 'ui' && p.arguments[0] === cur) return true;
          if (fn === 'uiDetails' && p.arguments[2] === cur) return true;
          return false;
        }
        if (ts.isConditionalExpression(p) || ts.isParenthesizedExpression(p) || ts.isBinaryExpression(p)) {
          cur = p;
          continue;
        }
        return false;
      }
      return false;
    };
    const visit = node => {
      if (ts.isJsxText(node)) {
        const v = node.text.trim();
        if (CJK.test(v)) bareCjk.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} ${v}`);
      } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        const v = node.text;
        if (isUiKeyArg(node)) allKeys.add(v);
        else if (isInsideTable(node)) {
          if (CJK.test(v)) allKeys.add(v);
        } else if (CJK.test(v)) {
          bareCjk.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} ${v}`);
        }
      } else if (ts.isTemplateExpression(node) && CJK.test(node.getText(sf))) {
        bareCjk.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} ${node.getText(sf)}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  assert.deepEqual(bareCjk, [], 'Untranslated bare CJK strings remain in src-v2/');
  assert.ok(allKeys.size >= 400, 'Expected full UI v2 catalog coverage');
  for (const key of allKeys) {
    assert.ok(Object.hasOwn(messages, key), 'Missing shared/ui-messages.mjs key: ' + key);
    const entry = messages[key];
    assert.ok(typeof entry['zh-CN'] === 'string' && entry['zh-CN'].trim().length > 0, 'Empty zh-CN for ' + key);
    assert.ok(typeof entry.en === 'string' && entry.en.trim().length > 0, 'Empty en for ' + key);
    assert.ok(!CJK.test(entry.en), 'CJK leaked into English entry for ' + key + ': ' + entry.en);
    assert.ok(!entry['zh-CN'].includes('後') && !entry['zh-CN'].includes('於'), 'Traditional char in zh-CN: ' + key);
  }
});

test('UI v2 rendered components switch completely to English with zero CJK chrome leakage while keeping user data opaque', async () => {
  const Module = require('node:module');
  const ts = require('typescript');
  const { pathToFileURL } = require('node:url');
  const locale = await import(pathToFileURL(path.join(ROOT, 'shared/ui-locale.mjs')).href);
  const core = await import(pathToFileURL(path.join(ROOT, 'shared/core.mjs')).href);
  const connState = await import(pathToFileURL(path.join(ROOT, 'shared/connection-state.mjs')).href);
  const canvasDrag = await import(pathToFileURL(path.join(ROOT, 'shared/canvas-drag.mjs')).href);
  const genLabel = await import(pathToFileURL(path.join(ROOT, 'shared/generation-label.mjs')).href);
  const agentDesc = await import(pathToFileURL(path.join(ROOT, 'shared/agent-description.mjs')).href);

  const loadUI = (rel, mocks) => {
    const file = path.join(ROOT, rel);
    const m = new Module(file, module);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    const orig = m.require.bind(m);
    m.require = name => {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (name.endsWith('.css')) return {};
      const resolved = name.startsWith('.') && ['.tsx', '.ts'].map(ext => path.resolve(path.dirname(file), name) + ext).find(p => fs.existsSync(p));
      return resolved ? loadUI(path.relative(ROOT, resolved), mocks) : orig(name);
    };
    m._compile(
      ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 }
      }).outputText,
      file
    );
    return m.exports;
  };

  const makeHooks = () => {
    let cursor = 0, slots = [], effects = [];
    const react = {
      createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
      Fragment: 'fragment',
      memo: c => c,
      useCallback: fn => fn,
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
    return {
      react,
      render(comp, props) {
        cursor = 0; effects = [];
        const tree = comp(props);
        for (const f of effects) f();
        return tree;
      },
      dispose() { for (const s of slots) s?.cleanup?.(); }
    };
  };

  const collectStrings = (tree, out = []) => {
    if (typeof tree === 'string' || typeof tree === 'number') out.push(String(tree));
    else if (tree && typeof tree === 'object') {
      for (const k of ['aria-label', 'title', 'placeholder']) {
        if (typeof tree.props?.[k] === 'string') out.push(tree.props[k]);
      }
      for (const c of (tree.props?.children ?? []).flat(Infinity)) collectStrings(c, out);
    }
    return out;
  };

  const prevWindow = global.window;
  const prevLang = locale.localeStore.getSnapshot();
  global.window = {
    canvasAPI: {
      windowChrome: { nativeControls: false },
      agentStatus: async () => ({ ok: true, value: { proposals: [] } }),
      libraryPersistenceStatus: async () => ({ ok: true, value: { pending: null } }),
      apiUiRead: async () => ({ ok: true, value: { config: { routings: [], connections: [], models: [] }, platforms: [] } }),
      apiUiCredentialStatus: async () => ({ ok: true, value: [] }),
      mcpClientSettings: async () => ({ ok: true, value: { clients: [] } })
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const icons = new Proxy({}, { get: (_t, k) => String(k) });
  const opaqueTokens = ['OPAQUE_PROJ_取消', 'OPAQUE_DESC_保存.png', 'OPAQUE_NODE_生成中', 'OPAQUE_GRAPH_画布'];
  const stripOpaque = s => opaqueTokens.reduce((acc, tok) => acc.split(tok).join(''), s);
  const assertNoChromeCjk = (label, tree) => {
    const all = collectStrings(tree);
    const leaks = all.filter(s => /[\u4e00-\u9fff]/.test(stripOpaque(s)));
    assert.deepEqual(leaks, [], `${label} leaked CJK in English mode: ${JSON.stringify(leaks)}`);
    return all.join(' | ');
  };

  try {
    locale.localeStore.setLanguage('en');

    // 1. TopBar
    {
      const h = makeHooks();
      const { TopBar } = loadUI('src-v2/components/TopBar.tsx', {
        react: h.react, 'lucide-react': icons,
        '../../shared/ui-locale.mjs': locale, '../../shared/connection-state.mjs': connState
      });
      const tree = h.render(TopBar, {
        graph: { projectId: 'p1', graphId: 'g1', name: 'OPAQUE_GRAPH_画布' },
        workspace: { projects: [{ id: 'p1', name: 'OPAQUE_PROJ_取消' }] },
        dirty: true, busy: false, theme: 'dark',
        onHome() {}, onSwitchProject() {}, onSave() {}, onToggleTheme() {}, onOpenSettings() {}, onOpenAgent() {}, onExit() {}
      });
      const text = assertNoChromeCjk('TopBar', tree);
      assert.ok(text.includes('AICG Workbench'));
      assert.ok(text.includes('Settings'));
      assert.ok(text.includes('OPAQUE_PROJ_取消'));
      h.dispose();
    }

    // 2. HomeView
    {
      const h = makeHooks();
      const { HomeView } = loadUI('src-v2/components/HomeView.tsx', {
        react: h.react, 'lucide-react': icons, '../../shared/ui-locale.mjs': locale
      });
      const tree = h.render(HomeView, {
        workspace: { projects: [{ id: 'p1', name: 'OPAQUE_PROJ_取消', description: 'OPAQUE_DESC_保存.png' }], tasks: [] },
        busy: false, theme: 'light',
        onToggleTheme() {}, onOpenProject() {}, onCreateProject: async () => ({ ok: true }), onOpenSettings() {}
      });
      const text = assertNoChromeCjk('HomeView', tree);
      assert.ok(text.includes('Your Creative Space'));
      assert.ok(text.includes('New Project'));
      assert.ok(text.includes('OPAQUE_PROJ_取消'));
      assert.ok(text.includes('OPAQUE_DESC_保存.png'));
      h.dispose();
    }

    // 3. SetupCenterModal (all 3 tabs)
    for (const tab of ['engines', 'agent', 'general']) {
      const h = makeHooks();
      const { SetupCenterModal } = loadUI('src-v2/components/SetupCenterModal.tsx', {
        react: h.react, 'lucide-react': icons,
        '../../shared/ui-locale.mjs': locale,
        '../../src/LanguageSwitch.mjs': { LanguageSwitch: () => 'lang-switch' }
      });
      const tree = h.render(SetupCenterModal, {
        open: true, initialTab: tab, theme: 'dark',
        state: { libraryRevision: 1, savedRevision: 1, graph: { projectId: 'p1' } },
        onClose() {}, onTheme() {}, onOpenLegacyModels() {}, onOpenShortcuts() {}, onOpenBackups() {}, onBytePlusConnect() {}, onNotify() {}
      });
      const text = assertNoChromeCjk(`SetupCenterModal(${tab})`, tree);
      assert.ok(text.includes('Settings Center'));
      if (tab === 'engines') assert.ok(text.includes('Engines & Keys'));
      if (tab === 'agent') assert.ok(text.includes('Authorized Assistants'));
      if (tab === 'general') assert.ok(text.includes('Interface Language'));
      h.dispose();
    }

    // 4. AgentHubModal
    {
      const h = makeHooks();
      const { AgentHubModal } = loadUI('src-v2/components/AgentHubModal.tsx', {
        react: h.react, 'lucide-react': icons,
        '../../shared/ui-locale.mjs': locale,
        '../../shared/connection-state.mjs': connState,
        '../../shared/agent-description.mjs': agentDesc
      });
      const tree = h.render(AgentHubModal, {
        open: true, graph: { projectId: 'p1', graphId: 'g1', name: 'OPAQUE_GRAPH_画布', nodes: [] },
        hasDraft: true, onClose() {}, onState() {}, onOpenAgentSetup() {}
      });
      const text = assertNoChromeCjk('AgentHubModal', tree);
      assert.ok(text.includes('AI Assistant Hub'));
      assert.ok(text.includes('OPAQUE_GRAPH_画布'));
      h.dispose();
    }

    // 5. CanvasNodeCard
    {
      const h = makeHooks();
      const { CanvasNodeCard } = loadUI('src-v2/components/CanvasNodeCard.tsx', {
        react: h.react, 'lucide-react': icons,
        '@xyflow/react': { Handle: 'handle', Position: { Left: 'left', Right: 'right' } },
        '../../shared/ui-locale.mjs': locale,
        '../../shared/canvas-drag.mjs': canvasDrag,
        '../../shared/generation-label.mjs': genLabel,
        '../../shared/core.mjs': core,
        '../../src/CardVideo': { CardVideo: 'video' },
        '../../src/CompositionNode': { CompositionNode: 'compose' },
        '../../src/VideoProgress': { VideoProgress: () => null }
      });
      const node = {
        id: 'n1', humanCode: 'V01', label: 'OPAQUE_NODE_生成中', kind: 'generate.video',
        payload: { providerInputSelection: { mode: 'FIRST_FRAME', parameters: { aspect_ratio: '16:9', duration: 5 } } },
        ports: [{ id: 'p1', key: 'firstFrame', direction: 'in', type: 'image' }],
        dependencyIssues: []
      };
      const tree = h.render(CanvasNodeCard, {
        selected: true,
        data: {
          node, graph: { results: {}, runs: {}, mediaVersions: {}, reviews: {}, edges: [] },
          hasDraft: false, hasCardDraft: true, busy: false,
          inspect() {}, editText() {}, view() {}, openQuickMenu() {}, action() {}, queryRun() {}
        }
      });
      const text = assertNoChromeCjk('CanvasNodeCard', tree);
      assert.ok(text.includes('First frame'));
      assert.ok(text.includes('Ready'));
      assert.ok(text.includes('OPAQUE_NODE_生成中'));
      h.dispose();
    }
  } finally {
    locale.localeStore.setLanguage(prevLang);
    global.window = prevWindow;
  }
});
