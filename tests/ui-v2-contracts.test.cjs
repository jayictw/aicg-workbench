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

test('UI v2 3D Studio wires prop controls, mode/pose guards, camera target, backdrop toggles, ambient, and light aim', async () => {
  const studioSrc = read('src-v2/components/StudioModalV2.tsx');
  assert.match(studioSrc, /setPropsInteraction/);
  assert.match(studioSrc, /\bnewProp\b/);
  assert.match(studioSrc, /\bassertPropCapacity\b/);
  assert.match(studioSrc, /spatialContract\.maximumProps/);
  assert.match(studioSrc, /overPropCapacity/);
  assert.match(studioSrc, /setPoseEditing\(false\)/);
  assert.match(studioSrc, /===\s*'scale'\s*\?\s*'translate'/);
  assert.match(studioSrc, /backdrop\.show/);
  assert.match(studioSrc, /backdrop\.ground/);
  assert.match(studioSrc, /scene\.ambient/);
  assert.match(studioSrc, /light\.aim/);
  assert.match(studioSrc, /function\s+lightAim\b/);
  assert.match(studioSrc, /scene\.target/);

  const Module = require('node:module');
  const ts = require('typescript');
  const { pathToFileURL } = require('node:url');
  const locale = await import(pathToFileURL(path.join(ROOT, 'shared/ui-locale.mjs')).href);
  const provenance = await import(pathToFileURL(path.join(ROOT, 'shared/studio-provenance.mjs')).href);

  const loadTs = (rel, mocks) => {
    const file = path.join(ROOT, rel);
    const m = new Module(file, module);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    const orig = m.require.bind(m);
    m.require = name => {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (name.endsWith('.css')) return {};
      if (name.startsWith('.')) {
        const direct = path.resolve(path.dirname(file), name);
        const resolved = ['.tsx', '.ts', ''].map(ext => direct + ext).find(p => fs.existsSync(p) && fs.statSync(p).isFile());
        if (resolved) return loadTs(path.relative(ROOT, resolved), mocks);
      }
      return orig(name);
    };
    m._compile(
      ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 }
      }).outputText,
      file
    );
    return m.exports;
  };

  let cursor = 0, slots = [], effects = [];
  let invalidInputs = [];
  const react = {
    createElement: (type, props, ...children) => {
      if (props?.ref && typeof props.ref === 'object') {
        props.ref.current = props.ref.current ?? {
          querySelector: () => invalidInputs[0] ?? null,
          querySelectorAll: sel => (sel === 'input:invalid' ? invalidInputs : [])
        };
      }
      return { type, props: { ...props, children } };
    },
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
  const render = (comp, props) => {
    cursor = 0; effects = [];
    const tree = comp(props);
    for (const f of effects) f();
    return tree;
  };
  const findAll = (node, pred, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { for (const x of node) findAll(x, pred, out); return out; }
    if (pred(node)) out.push(node);
    const ch = node.props?.children;
    if (ch !== undefined) findAll(Array.isArray(ch) ? ch.flat(Infinity) : ch, pred, out);
    return out;
  };
  const textOf = node => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    const ch = node.props?.children;
    return ch === undefined ? '' : textOf(Array.isArray(ch) ? ch.flat(Infinity) : ch);
  };

  let engineInstance = null;
  class FakeStageEngine {
    constructor() {
      this.updates = [];
      this.poseCalls = [];
      this.lockedCalls = [];
      this.propSelect = null;
      this.propMove = null;
      this.personSelect = null;
      engineInstance = this;
    }
    update(config, selected, mode) { this.updates.push({ config: structuredClone(config), selected, mode }); }
    setEditingLocked(v) { this.lockedCalls.push(v); }
    load() { return Promise.resolve({ accepted: true, contentId: null }); }
    focusSubject() {}
    setPeopleInteraction(id, onMove, onSelect) { this.personId = id; this.personMove = onMove; this.personSelect = onSelect; }
    setPropsInteraction(id, onMove, onSelect) { this.propId = id; this.propMove = onMove; this.propSelect = onSelect; }
    setPoseEditing(enabled, joint) { this.poseCalls.push({ enabled, joint }); }
    orientation(which) { return which === 'light' ? [12, 34, 56] : [1, 2, 3]; }
    dispose() {}
  }

  const prevWindow = global.window;
  const prevLang = locale.localeStore.getSnapshot();
  global.window = { canvasAPI: {}, addEventListener() {}, removeEventListener() {} };

  try {
    locale.localeStore.setLanguage('zh-CN');
    const icons = new Proxy({}, { get: (_t, k) => String(k) });
    const stateMod = loadTs('src/stage3d/state.ts', {});
    const spatialMod = loadTs('src/stage3d/spatial-state.ts', {});
    const studioMod = loadTs('src-v2/components/StudioModalV2.tsx', {
      react,
      'lucide-react': icons,
      '../../shared/ui-locale.mjs': locale,
      '../shared/studio-provenance.mjs': provenance,
      '../../src/stage3d/engine': { StageEngine: FakeStageEngine },
      '../../src/stage3d/builtin-pose-presets': { applyBuiltin: s => s },
      '../../src/StudioPoseControls': {
        StudioPoseControls: ({ editing, onEditing }) => ({ type: 'StudioPoseControls', props: { editing, onEditing } })
      }
    });

    const owner = { libraryId: 'lib1', copyId: 'copy1', projectId: 'proj1', graphId: 'g1' };
    const studioId = 'studio-1';
    const baseScene = spatialMod.enablePeople(
      { ...stateMod.defaultStage(), subject: { kind: 'builtin', id: 'person' } },
      studioId,
      'person-1'
    );
    const appliedScenes = [];
    let currentRecord = {
      owner,
      studioId,
      sceneRevision: 1,
      graphRevision: 1,
      dirty: false,
      personMaterials: [{ assetNodeId: 'asset-1', mediaVersionId: 'mv-1', sha256: 'a'.repeat(64), name: 'ProductRef.png', available: true }],
      scene: structuredClone(baseScene)
    };
    const adapter = {
      readStudio: async () => structuredClone(currentRecord),
      applyStudio: async q => {
        appliedScenes.push(structuredClone(q.scene));
        currentRecord = { ...currentRecord, sceneRevision: currentRecord.sceneRevision + 1, scene: structuredClone(q.scene) };
        return structuredClone(currentRecord);
      },
      publishStudioPng: async () => ({ assetId: 'a1', versionId: 'v1' })
    };
    const props = { owner, studioId, adapter, onClose() {} };

    let tree = render(studioMod.StudioModalV2, props);
    await new Promise(r => setTimeout(r, 0));
    tree = render(studioMod.StudioModalV2, props);
    await new Promise(r => setTimeout(r, 0));
    tree = render(studioMod.StudioModalV2, props);

    assert.ok(engineInstance, 'StageEngine must initialize');
    assert.equal(typeof engineInstance.propSelect, 'function', 'setPropsInteraction must wire onSelect');
    assert.equal(typeof engineInstance.propMove, 'function', 'setPropsInteraction must wire onMove');

    // Enable pose editing first, then add a prop — pose editing must turn off and selected must become 'prop'
    const poseBtn = findAll(tree, n => n.type === 'button' && textOf(n).includes('调关节'))[0];
    assert.ok(poseBtn);
    poseBtn.props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.poseCalls.at(-1).enabled, true);

    const addPropBtn = findAll(tree, n => n.type === 'button' && textOf(n).includes('添加道具'))[0];
    assert.ok(addPropBtn, 'Add prop button must exist');
    addPropBtn.props.onClick();
    tree = render(studioMod.StudioModalV2, props);

    assert.equal(engineInstance.poseCalls.at(-1).enabled, false, 'Adding prop must disable pose editing');
    assert.equal(engineInstance.updates.at(-1).selected, 'prop');
    assert.equal(engineInstance.updates.at(-1).mode, 'translate');
    assert.equal(engineInstance.updates.at(-1).config.props.length, 1);

    // Switch shape to sphere and gizmo mode to scale
    const sphereBtn = findAll(tree, n => n.type === 'button' && textOf(n).trim() === '球体')[0];
    assert.ok(sphereBtn, 'Sphere shape chip must exist');
    sphereBtn.props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).config.props[0].shape, 'sphere');

    const scaleBtn = findAll(tree, n => n.type === 'button' && textOf(n).includes('缩放'))[0];
    assert.ok(scaleBtn, 'Scale mode button must exist');
    scaleBtn.props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).mode, 'scale');
    assert.equal(engineInstance.updates.at(-1).selected, 'prop');

    // Viewport personSelect while in 'scale' mode must switch to 'subject' and reset 'scale' to 'translate'
    engineInstance.personSelect('person-1');
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).selected, 'subject');
    assert.equal(engineInstance.updates.at(-1).mode, 'translate');

    // Viewport propSelect while pose editing is true must force poseEditing=false and selected='prop'
    const poseBtn2 = findAll(tree, n => n.type === 'button' && textOf(n).includes('调关节'))[0];
    poseBtn2.props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.poseCalls.at(-1).enabled, true);

    const addedPropId = engineInstance.updates.at(-1).config.props[0].id;
    engineInstance.propSelect(addedPropId);
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.poseCalls.at(-1).enabled, false, 'Viewport propSelect must disable pose editing');
    assert.equal(engineInstance.updates.at(-1).selected, 'prop');

    // Switch back to scale, then click Camera toolbar button — must reset scale off
    findAll(tree, n => n.type === 'button' && textOf(n).includes('缩放'))[0].props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).mode, 'scale');

    findAll(tree, n => n.type === 'button' && textOf(n).includes('相机'))[0].props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).selected, 'camera');
    assert.equal(engineInstance.updates.at(-1).mode, 'translate');

    // Re-select prop chip -> scale -> click person chip -> must reset scale off
    findAll(tree, n => n.type === 'button' && textOf(n).includes('1. 道具01'))[0].props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).selected, 'prop');
    findAll(tree, n => n.type === 'button' && textOf(n).includes('缩放'))[0].props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).mode, 'scale');
    findAll(tree, n => n.type === 'button' && textOf(n).includes('1. 人物01'))[0].props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).selected, 'subject');
    assert.equal(engineInstance.updates.at(-1).mode, 'translate');

    // Verify propMove updates matching prop, precision transform inputs & materialRef work, and delete exits 'prop'/'scale'
    engineInstance.propMove(addedPropId, [1, 2, 3], [10, 20, 30], [2, 2, 2]);
    tree = render(studioMod.StudioModalV2, props);
    assert.deepEqual(engineInstance.updates.at(-1).config.props[0].position, [1, 2, 3]);
    assert.deepEqual(engineInstance.updates.at(-1).config.props[0].scale, [2, 2, 2]);

    const posInputs = findAll(tree, n => n.type === 'label' && textOf(n).startsWith('位置 '));
    const propPosInputs = posInputs.slice(-3);
    assert.equal(propPosInputs.length, 3, 'Prop position X/Y/Z inputs must render');
    for (const lbl of propPosInputs) {
      assert.equal(findAll(lbl, n => n.type === 'input')[0].props.step, 'any', 'Prop position input must use step="any"');
    }
    const rotInputs = findAll(tree, n => n.type === 'label' && textOf(n).startsWith('旋转 '));
    assert.equal(rotInputs.length, 3, 'Prop rotation X/Y/Z inputs must render');
    for (const lbl of rotInputs) {
      assert.equal(findAll(lbl, n => n.type === 'input')[0].props.step, 'any', 'Prop rotation input must use step="any"');
    }
    const scaleInputs = findAll(tree, n => n.type === 'label' && textOf(n).startsWith('缩放 '));
    assert.equal(scaleInputs.length, 3, 'Prop scale X/Y/Z inputs must render');
    for (const lbl of scaleInputs) {
      assert.equal(findAll(lbl, n => n.type === 'input')[0].props.step, 'any', 'Prop scale input must use step="any"');
    }
    const scaleX = findAll(scaleInputs[0], n => n.type === 'input')[0];
    scaleX.props.onChange({ target: { valueAsNumber: 0 } });
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).config.props[0].scale[0], 2, 'Out-of-range scale 0 must be rejected');
    scaleX.props.onChange({ target: { valueAsNumber: 3.5 } });
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).config.props[0].scale[0], 3.5);

    const propMatSelect = findAll(tree, n => n.type === 'label' && textOf(n).includes('关联产品参考图（仅记录）'))[0];
    assert.ok(propMatSelect, 'Prop materialRef select must render');
    findAll(propMatSelect, n => n.type === 'select')[0].props.onChange({ target: { value: 'asset-1|mv-1' } });
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).config.props[0].materialRef.assetNodeId, 'asset-1');

    // Camera tab: target XYZ inputs
    findAll(tree, n => n.type === 'button' && String(n.props?.className ?? '').includes('v2-studio-tab') && textOf(n).includes('机位构图'))[0].props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    const targetLabels = findAll(tree, n => n.type === 'label' && textOf(n).includes('目标焦点'));
    assert.equal(targetLabels.length, 3, 'Camera tab must expose X/Y/Z target inputs');
    for (const lbl of targetLabels) {
      assert.equal(findAll(lbl, n => n.type === 'input')[0].props.step, 'any', 'Camera target input must use step="any"');
    }
    const targetXInput = findAll(targetLabels[0], n => n.type === 'input')[0];
    targetXInput.props.onChange({ target: { valueAsNumber: 1.25 } });
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).config.target[0], 1.25);

    // action() must ignore pure stepMismatch but still block rangeOverflow and valueMissing
    let reportCalls = 0;
    invalidInputs = [{ validity: { stepMismatch: true }, reportValidity() { reportCalls++; } }];
    findAll(tree, n => n.type === 'button' && textOf(n).includes('仅应用'))[0].props.onClick();
    await new Promise(r => setTimeout(r, 0));
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(reportCalls, 0, 'action() must ignore pure stepMismatch');
    assert.equal(appliedScenes.length, 1, 'action() must proceed with apply when only stepMismatch is set');

    findAll(tree, n => n.type === 'label' && textOf(n).includes('目标焦点'))
      .map(lbl => findAll(lbl, n => n.type === 'input')[0])[0]
      .props.onChange({ target: { valueAsNumber: 1.5 } });
    tree = render(studioMod.StudioModalV2, props);
    invalidInputs = [{ validity: { stepMismatch: true, rangeOverflow: true }, reportValidity() { reportCalls++; } }];
    findAll(tree, n => n.type === 'button' && textOf(n).includes('仅应用'))[0].props.onClick();
    await new Promise(r => setTimeout(r, 0));
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(reportCalls, 1, 'action() must call reportValidity on rangeOverflow');
    assert.equal(appliedScenes.length, 1, 'action() must block apply on rangeOverflow');
    assert.ok(textOf(findAll(tree, n => n.props?.role === 'status')[0]).includes('请检查输入的数值范围'));

    invalidInputs = [{ validity: { valueMissing: true }, reportValidity() { reportCalls++; } }];
    findAll(tree, n => n.type === 'button' && textOf(n).includes('仅应用'))[0].props.onClick();
    await new Promise(r => setTimeout(r, 0));
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(reportCalls, 2, 'action() must call reportValidity on valueMissing');
    assert.equal(appliedScenes.length, 1, 'action() must block apply on valueMissing');
    invalidInputs = [];

    // Lighting tab: backdrop.show, backdrop.ground, ambient, light.aim
    findAll(tree, n => n.type === 'button' && String(n.props?.className ?? '').includes('v2-studio-tab') && textOf(n).includes('灯光背景'))[0].props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    const showBackdropToggle = findAll(tree, n => n.type === 'label' && textOf(n).includes('显示纯色背景'))[0];
    const groundToggle = findAll(tree, n => n.type === 'label' && textOf(n).includes('地面显示'))[0];
    const lightAimToggle = findAll(tree, n => n.type === 'label' && textOf(n).includes('主灯锁定朝向主体'))[0];
    assert.ok(showBackdropToggle && showBackdropToggle.props.className === 'v2-studio-toggle');
    assert.ok(groundToggle && groundToggle.props.className === 'v2-studio-toggle');
    assert.ok(lightAimToggle && lightAimToggle.props.className === 'v2-studio-toggle');
    findAll(showBackdropToggle, n => n.type === 'input')[0].props.onChange({ target: { checked: false } });
    findAll(groundToggle, n => n.type === 'input')[0].props.onChange({ target: { checked: false } });
    findAll(lightAimToggle, n => n.type === 'input')[0].props.onChange({ target: { checked: false } });
    const ambientInput = findAll(tree, n => n.type === 'input' && n.props.type === 'range' && n.props.max === 2 && n.props.step === 0.05)[0];
    assert.ok(ambientInput, 'Ambient slider must exist with max=2, step=0.05');
    ambientInput.props.onChange({ target: { value: '0.85' } });
    tree = render(studioMod.StudioModalV2, props);
    const updatedCfg = engineInstance.updates.at(-1).config;
    assert.equal(updatedCfg.backdrop.show, false);
    assert.equal(updatedCfg.backdrop.ground, false);
    assert.equal(updatedCfg.ambient, 0.85);
    assert.equal(updatedCfg.light.aim, 'free');
    assert.deepEqual(updatedCfg.light.rotation, [12, 34, 56]);
    assert.equal(engineInstance.updates.at(-1).mode, 'translate');

    // Back to subject tab: add up to 8 props, confirm disabled at 8, and delete selected prop resets 'scale' & 'prop'
    findAll(tree, n => n.type === 'button' && String(n.props?.className ?? '').includes('v2-studio-tab') && textOf(n).includes('人物姿势'))[0].props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    for (let k = 2; k <= 8; k++) {
      findAll(tree, n => n.type === 'button' && textOf(n).includes('添加道具'))[0].props.onClick();
      tree = render(studioMod.StudioModalV2, props);
    }
    assert.equal(engineInstance.updates.at(-1).config.props.length, 8);
    const addAt8 = findAll(tree, n => n.type === 'button' && textOf(n).includes('添加道具'))[0];
    assert.equal(addAt8.props.disabled, true, 'Add prop button must disable at 8 props');

    findAll(tree, n => n.type === 'button' && textOf(n).includes('缩放'))[0].props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).mode, 'scale');
    const delButtons = findAll(tree, n => n.type === 'button' && String(n.props?.className ?? '').includes('v2-danger') && textOf(n).includes('删除'));
    delButtons.at(-1).props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    assert.equal(engineInstance.updates.at(-1).config.props.length, 7);
    assert.equal(engineInstance.updates.at(-1).selected, 'subject');
    assert.equal(engineInstance.updates.at(-1).mode, 'translate');

    // Over-prop capacity (9 props) renders dedicated alert banner, locks engine, and allows deletion back to 8
    const ninePropsScene = structuredClone(baseScene);
    ninePropsScene.props = Array.from({ length: 9 }, (_, i) =>
      spatialMod.newProp(studioId, `P${i + 1}`, `over-prop-${i + 1}`, 'box', [i * 0.5, 0.5, 0])
    );
    let changeCb = null;
    const overRecord = { owner, studioId, sceneRevision: 1, graphRevision: 1, dirty: false, scene: ninePropsScene };
    let slots2 = [];
    const savedSlots = slots;
    slots = slots2;
    const overAdapter = {
      onChange: cb => { changeCb = cb; return () => {}; },
      readStudio: async () => structuredClone(overRecord),
      applyStudio: async q => ({ ...overRecord, sceneRevision: overRecord.sceneRevision + 1, scene: structuredClone(q.scene) }),
      publishStudioPng: async () => ({ assetId: 'a1', versionId: 'v1' })
    };
    const overProps = { owner, studioId, adapter: overAdapter, onClose() {} };
    let t2 = render(studioMod.StudioModalV2, overProps);
    await new Promise(r => setTimeout(r, 0));
    t2 = render(studioMod.StudioModalV2, overProps);
    await new Promise(r => setTimeout(r, 0));
    t2 = render(studioMod.StudioModalV2, overProps);
    assert.ok(textOf(t2).includes('场景内道具超过 8 个上限，请先删减至 8 个以内后再应用。'));
    assert.equal(engineInstance.lockedCalls.at(-1), true);
    // Select prop 9, enter scale mode, then external onChange removes prop 9 -> sync effect exits 'prop' and 'scale'
    findAll(t2, n => n.type === 'button' && textOf(n).includes('9. P9'))[0].props.onClick();
    t2 = render(studioMod.StudioModalV2, overProps);
    findAll(t2, n => n.type === 'button' && textOf(n).includes('缩放'))[0].props.onClick();
    t2 = render(studioMod.StudioModalV2, overProps);
    assert.equal(engineInstance.updates.at(-1).selected, 'prop');
    assert.equal(engineInstance.updates.at(-1).mode, 'scale');
    overRecord.scene = structuredClone(ninePropsScene);
    overRecord.scene.props = overRecord.scene.props.slice(0, 8);
    overRecord.sceneRevision = 2;
    changeCb();
    await new Promise(r => setTimeout(r, 0));
    t2 = render(studioMod.StudioModalV2, overProps);
    t2 = render(studioMod.StudioModalV2, overProps);
    assert.equal(engineInstance.updates.at(-1).selected, 'subject');
    assert.equal(engineInstance.updates.at(-1).mode, 'translate');
    assert.equal(engineInstance.lockedCalls.at(-1), false);
    for (const s of slots2) s?.cleanup?.();
    slots = savedSlots;
  } finally {
    for (const s of slots) s?.cleanup?.();
    locale.localeStore.setLanguage(prevLang);
    global.window = prevWindow;
  }
});

test('StudioModalV2 translates every ui() key to English with zero CJK leakage', async () => {
  const ts = require('typescript');
  const Module = require('node:module');
  const { pathToFileURL } = require('node:url');
  const locale = await import(pathToFileURL(path.join(ROOT, 'shared/ui-locale.mjs')).href);
  const provenance = await import(pathToFileURL(path.join(ROOT, 'shared/studio-provenance.mjs')).href);
  const { messages } = locale;
  const CJK = /[\u4e00-\u9fff]/;

  const file = path.join(ROOT, 'src-v2/components/StudioModalV2.tsx');
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const studioKeys = new Set();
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
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (isUiKeyArg(node)) studioKeys.add(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const prevLang = locale.localeStore.getSnapshot();
  const prevWindow = global.window;
  global.window = { canvasAPI: {}, addEventListener() {}, removeEventListener() {} };

  try {
    locale.localeStore.setLanguage('en');
    const sampleVars = { count: 1, n: '01', deg: 0, axis: 'X', view: 'Front' };
    for (const key of studioKeys) {
      assert.ok(Object.hasOwn(messages, key), 'Missing shared/ui-messages.mjs entry for StudioModalV2 key: ' + key);
      const translated = locale.ui(key, sampleVars);
      assert.ok(typeof translated === 'string' && translated.trim().length > 0, 'Empty en output for: ' + key);
      assert.ok(!CJK.test(translated), `StudioModalV2 ui('${key}') leaked CJK in en mode: ${translated}`);
    }

    // Also render all 3 tabs of StudioModalV2 in English mode and assert zero CJK chrome leakage
    const loadTs = (rel, mocks) => {
      const target = path.join(ROOT, rel);
      const m = new Module(target, module);
      m.filename = target;
      m.paths = Module._nodeModulePaths(path.dirname(target));
      const orig = m.require.bind(m);
      m.require = name => {
        if (Object.hasOwn(mocks, name)) return mocks[name];
        if (name.endsWith('.css')) return {};
        if (name.startsWith('.')) {
          const direct = path.resolve(path.dirname(target), name);
          const resolved = ['.tsx', '.ts', ''].map(ext => direct + ext).find(p => fs.existsSync(p) && fs.statSync(p).isFile());
          if (resolved) return loadTs(path.relative(ROOT, resolved), mocks);
        }
        return orig(name);
      };
      m._compile(
        ts.transpileModule(fs.readFileSync(target, 'utf8'), {
          compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 }
        }).outputText,
        target
      );
      return m.exports;
    };

    let cursor = 0, slots = [], effects = [];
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
    const render = (comp, props) => {
      cursor = 0; effects = [];
      const tree = comp(props);
      for (const f of effects) f();
      return tree;
    };
    const findAll = (node, pred, out = []) => {
      if (!node || typeof node !== 'object') return out;
      if (Array.isArray(node)) { for (const x of node) findAll(x, pred, out); return out; }
      if (pred(node)) out.push(node);
      const ch = node.props?.children;
      if (ch !== undefined) findAll(Array.isArray(ch) ? ch.flat(Infinity) : ch, pred, out);
      return out;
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

    const stateMod = loadTs('src/stage3d/state.ts', {});
    const spatialMod = loadTs('src/stage3d/spatial-state.ts', {});
    const studioMod = loadTs('src-v2/components/StudioModalV2.tsx', {
      react,
      'lucide-react': new Proxy({}, { get: (_t, k) => String(k) }),
      '../../shared/ui-locale.mjs': locale,
      '../shared/studio-provenance.mjs': provenance,
      '../../src/stage3d/engine': { StageEngine: class {} },
      '../../src/stage3d/builtin-pose-presets': { applyBuiltin: s => s },
      '../../src/StudioPoseControls': { StudioPoseControls: () => null }
    });

    const owner = { libraryId: 'lib1', copyId: 'copy1', projectId: 'proj1', graphId: 'g1' };
    const studioId = 'studio-1';
    const scene = spatialMod.enablePeople({ ...stateMod.defaultStage(), subject: { kind: 'builtin', id: 'person' } }, studioId, 'person-1');
    scene.props = [spatialMod.newProp(studioId, 'OPAQUE_PROP_道具', 'prop-1', 'box', [0, 0.5, 0])];
    const adapter = {
      readStudio: async () => ({ owner, studioId, sceneRevision: 1, graphRevision: 1, dirty: false, scene }),
      applyStudio: async q => ({ owner, studioId, sceneRevision: 2, graphRevision: 1, dirty: false, scene: q.scene }),
      publishStudioPng: async () => ({ assetId: 'a1', versionId: 'v1' })
    };

    const props = { owner, studioId, adapter, onClose() {} };
    let tree = render(studioMod.StudioModalV2, props);
    await new Promise(r => setTimeout(r, 0));
    tree = render(studioMod.StudioModalV2, props);
    // Click prop chip so prop inspector renders in English
    const propChip = findAll(tree, n => n.type === 'button' && collectStrings(n).join('').includes('OPAQUE_PROP_道具'))[0];
    assert.ok(propChip, 'Prop chip must render');
    propChip.props.onClick();
    tree = render(studioMod.StudioModalV2, props);

    const assertNoChromeCjk = (label, t) => {
      const joined = collectStrings(t).map(s => s.split('OPAQUE_PROP_道具').join('').split('人物01').join('')).join(' | ');
      assert.ok(!CJK.test(joined), `${label} leaked CJK in English mode: ${joined}`);
      return joined;
    };

    const tab1Text = assertNoChromeCjk('StudioModalV2(subject)', tree);
    assert.ok(tab1Text.includes(locale.ui('产品道具 ({count}/8)', { count: 1 })));
    assert.ok(tab1Text.includes(locale.ui('缩放')));

    findAll(
      tree,
      n => n.type === 'button' && String(n.props?.className ?? '').includes('v2-studio-tab') && collectStrings(n).join('').includes(locale.ui('机位构图'))
    )[0].props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    const tab2Text = assertNoChromeCjk('StudioModalV2(camera)', tree);
    assert.ok(tab2Text.includes(locale.ui('目标焦点 {axis}', { axis: 'X' })));

    findAll(
      tree,
      n => n.type === 'button' && String(n.props?.className ?? '').includes('v2-studio-tab') && collectStrings(n).join('').includes(locale.ui('灯光背景'))
    )[0].props.onClick();
    tree = render(studioMod.StudioModalV2, props);
    const tab3Text = assertNoChromeCjk('StudioModalV2(lighting)', tree);
    assert.ok(tab3Text.includes(locale.ui('显示纯色背景')));
    assert.ok(tab3Text.includes(locale.ui('地面显示')));
    assert.ok(tab3Text.includes(locale.ui('环境光强度')));
    assert.ok(tab3Text.includes(locale.ui('主灯锁定朝向主体')));
  } finally {
    locale.localeStore.setLanguage(prevLang);
    global.window = prevWindow;
  }
});
