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
