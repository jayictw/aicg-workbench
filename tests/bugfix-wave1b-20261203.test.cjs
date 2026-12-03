'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const { UnifiedRepository } = require('../desktop/unified-repository.cjs');
const { CanvasRepository } = require('../desktop/unified-canvas-repository.cjs');
const { CanvasService } = require('../desktop/service-v3.cjs');
const { publishSavedProviderResult } = require('../desktop/provider-canvas-publish.cjs');

const hash = v => crypto.createHash('sha256').update(v).digest('hex');
const uid = p => p + '-' + crypto.randomUUID();

function makePng(tag) {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(`SYNTHETIC-PNG-${tag}`, 'utf8')
  ]);
}

async function setupProject() {
  const core = await import('../shared/core.mjs');
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aicg-w1b-'));
  const libDir = path.join(dir, 'lib');
  const repo = new UnifiedRepository(libDir);
  repo.open();
  const pid = 'proj-w1b';
  const g = core.emptyGraph(uid);
  g.projectId = pid;
  g.name = 'Wave1B';
  g.revision = 1;
  core.assignCodes(g);
  core.validateGraph(g);

  const data = {
    schemaVersion: 7,
    libraryId: repo.identity.libraryId,
    editRevision: 1,
    media: {},
    business: {
      workspace: { stages: {}, projects: [{ id: pid, name: g.name, createdAt: 1, updatedAt: 1 }], tasks: [], images: {}, videos: {}, activeImage: null, activeVideo: null, assets: [], entities: [] },
      maps: { receipts: [], latest: [], handoffDigests: [], storyboardAttempts: [], updateAttempts: [] },
      generated: { version: 1, drafts: [], requests: [], results: [] },
      stageWork: [],
      stageDrafts: [],
      ui: { activeProjectId: pid },
      canvasSection: { version: 1, graphs: { [pid]: g }, originLinks: { [pid]: {} }, catalog: {}, legacySnapshots: [], migrationReceipts: [], workspaceReceipts: [] }
    }
  };
  let svc;
  const host = {
    root: libDir,
    repo,
    data,
    core,
    activeProjectId: pid,
    savedRevision: 0,
    isDirty: () => true,
    active: () => svc,
    close: async () => repo.close()
  };
  svc = new CanvasService(libDir);
  svc.host = host;
  svc.repo = new CanvasRepository(host, pid);
  await svc.repo.init();
  svc.core = core;
  svc.graph = g;
  svc.journal = path.join(svc.repo.root, 'command-audit.jsonl');

  const cmd = (op, id) =>
    svc.command({
      commandVersion: 1,
      commandId: 'cmd-' + id,
      projectId: svc.graph.projectId,
      graphId: svc.graph.graphId,
      expectedRevision: svc.graph.revision,
      operation: op
    });
  const provRoot = path.join(dir, 'provider-root');
  const resultsDir = path.join(provRoot, 'results');
  fs.mkdirSync(resultsDir, { recursive: true });
  return { dir, host, svc, cmd, provRoot, resultsDir };
}

test('Wave 1B #8: Undo after publishSavedProviderResult reverts prompt/settings while preserving generated results and still protecting node.create', async () => {
  const { historyTarget } = await import('../shared/history-actions.mjs');
  const { dir, host, svc, cmd, provRoot, resultsDir } = await setupProject();
  try {
    const cNode = cmd({ type: 'node.create', kind: 'generate.image', label: '图1', position: { x: 0, y: 0 } }, 'create-img1');
    const img1 = cNode.createdIds[0];
    cmd({ type: 'generation.configure', nodeId: img1, text: '初版提示词', promptMode: 'inline' }, 'prompt-1');
    cmd({ type: 'generation.configure', nodeId: img1, text: '修改后的提示词', promptMode: 'inline' }, 'prompt-2');

    const png1 = makePng('u1'), sha1 = hash(png1), tid1 = 'v1_UndoImg1';
    const file1 = hash(tid1) + '.' + sha1 + '.png';
    fs.writeFileSync(path.join(resultsDir, file1), png1);

    const pub = await publishSavedProviderResult({
      service: svc,
      root: provRoot,
      task: {
        operationId: 'gemini-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        taskId: tid1,
        status: 'COMPLETED',
        realAPI: 'NOT_RUN',
        snapshot: { protocol: 'GEMINI_OFFICIAL', provider: 'Google Gemini API', connectionId: 'c1', routingId: 'r1', modelName: 'gemini-3.1-flash-image', mode: 'TEXT_TO_IMAGE', prompt: '修改后的提示词', parameters: {} },
        result: { filename: file1, sha256: sha1, size: png1.length, mime: 'image/png', width: 512, height: 512, verified: true }
      },
      target: { nodeId: img1, expectedRevision: svc.graph.revision },
      guard: () => {},
      onPublished: () => {},
      inspect: async () => ({ type: 'image', mime: 'image/png', ext: '.png', size: png1.length, sha256: sha1, width: 512, height: 512 })
    });
    assert.equal(pub.imported, true);

    // Undo the prompt-2 edit immediately after publish -> must succeed without UNDO_CONFLICT and keep published results!
    const topUndo = historyTarget(svc.graph.operations, 'undo');
    assert.equal(topUndo, 'cmd-prompt-2');
    cmd({ type: 'undo', targetCommandId: topUndo }, 'undo-prompt-2');

    const nodeAfterUndo = svc.graph.nodes.find(n => n.id === img1);
    assert.equal(svc.graph.textVersions[nodeAfterUndo.payload.inlineTextVersionId].text, '初版提示词');
    assert.equal(nodeAfterUndo.payload.selectedResultId, pub.resultId, 'Published result must survive undo of prompt edit');
    assert.equal(nodeAfterUndo.payload.latestRunId, pub.runId);

    // Undo prompt-1 -> still succeeds cleanly
    cmd({ type: 'undo', targetCommandId: historyTarget(svc.graph.operations, 'undo') }, 'undo-prompt-1');
    // Undo node.create when node has published results -> MUST still refuse with UNDO_CONFLICT to protect generated media!
    assert.throws(
      () => cmd({ type: 'undo', targetCommandId: historyTarget(svc.graph.operations, 'undo') }, 'undo-create-blocked'),
      { code: 'UNDO_CONFLICT' }
    );
  } finally {
    await host.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Wave 1B #3: Upstream v2 exposes staleWiredEdges, rebinds cleanly, and relation.remove clears diverged providerInputSelection without zombie reference', async () => {
  const { providerSelectionFromGraph } = await import('../shared/task-settings.mjs');
  const { dir, host, svc, cmd, provRoot, resultsDir } = await setupProject();
  try {
    const img1 = cmd({ type: 'node.create', kind: 'generate.image', label: '上游图', position: { x: 0, y: 0 } }, 'c1').createdIds[0];
    const vid1 = cmd({ type: 'node.create', kind: 'generate.video', label: '下游视频', position: { x: 400, y: 0 } }, 'c2').createdIds[0];
    cmd({ type: 'task.model.set', nodeId: vid1, model: { version: 1, routingId: 'r-go', modelId: 'm-go', connectionId: 'c-go', inputKind: 'provider' } }, 'tm');

    const publishImg = async (tag, opId) => {
      const png = makePng(tag), sha = hash(png), tid = 'v1_Up' + tag;
      const file = hash(tid) + '.' + sha + '.png';
      fs.writeFileSync(path.join(resultsDir, file), png);
      return publishSavedProviderResult({
        service: svc,
        root: provRoot,
        task: {
          operationId: opId,
          taskId: tid,
          status: 'COMPLETED',
          realAPI: 'NOT_RUN',
          snapshot: { protocol: 'GEMINI_OFFICIAL', provider: 'Google Gemini API', connectionId: 'c1', routingId: 'r1', modelName: 'gemini-3.1-flash-image', mode: 'TEXT_TO_IMAGE', prompt: tag, parameters: {} },
          result: { filename: file, sha256: sha, size: png.length, mime: 'image/png', width: 512, height: 512, verified: true }
        },
        target: { nodeId: img1, expectedRevision: svc.graph.revision },
        guard: () => {},
        onPublished: () => {},
        inspect: async () => ({ type: 'image', mime: 'image/png', ext: '.png', size: png.length, sha256: sha, width: 512, height: 512 })
      });
    };

    const p1 = await publishImg('v1', 'gemini-11111111-1111-4111-8111-111111111111');
    const e1 = cmd({ type: 'frame.set', nodeId: vid1, role: 'firstFrame', sourceNodeId: img1, mediaVersionId: p1.mediaVersionId }, 'ff-v1').createdIds[0];

    // Upstream generates v2 -> edge e1 is now stale
    const p2 = await publishImg('v2', 'gemini-22222222-2222-4222-8222-222222222222');
    const wiredBeforeRebind = providerSelectionFromGraph(svc.graph, vid1);
    assert.equal(wiredBeforeRebind.hasStaleWiredEdges, true);
    assert.equal(wiredBeforeRebind.staleWiredEdges.length, 1);
    assert.equal(wiredBeforeRebind.staleWiredEdges[0].edgeId, e1);
    assert.equal(wiredBeforeRebind.staleWiredEdges[0].currentMediaVersionId, p2.mediaVersionId);

    // Suppose providerInputSelection was updated to v2 while edge e1 was still pinned to v1 -> relation.remove must still trim it cleanly (no zombie reference!)
    const m2 = svc.graph.mediaVersions[p2.mediaVersionId];
    cmd({
      type: 'provider.selection.set',
      nodeId: vid1,
      selection: {
        version: 1,
        mode: 'FIRST_FRAME',
        selections: [{ assetNodeId: img1, mediaVersionId: p2.mediaVersionId, contentSha256: m2.sha256, role: 'FIRST_FRAME', sequenceIndex: 0 }],
        parameters: {},
        defaults: {}
      }
    }, 'psel-v2');
    cmd({ type: 'relation.remove', edgeId: e1, targetNodeId: vid1 }, 'rem-stale');
    assert.equal(svc.graph.nodes.find(n => n.id === vid1).payload.providerInputSelection.selections.length, 0);

    // Also test edge.rebind flow from v1 -> v2
    const e2 = cmd({ type: 'frame.set', nodeId: vid1, role: 'firstFrame', sourceNodeId: img1, mediaVersionId: p2.mediaVersionId }, 'ff-v2').createdIds[0];
    const p3 = await publishImg('v3', 'gemini-33333333-3333-4333-8333-333333333333');
    assert.equal(providerSelectionFromGraph(svc.graph, vid1).hasStaleWiredEdges, true);
    cmd({ type: 'edge.rebind', edgeId: e2 }, 'rebind-v3');
    const wiredAfterRebind = providerSelectionFromGraph(svc.graph, vid1);
    assert.equal(wiredAfterRebind.hasStaleWiredEdges, false);
    assert.equal(wiredAfterRebind.selectionsByMode.FIRST_FRAME[0].mediaVersionId, p3.mediaVersionId);
  } finally {
    await host.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Wave 1B #1, #2, #9, #10: Source contracts for LibTvDock polling/draft-cleanup, non-hijacked run.start, and VideoInspector provider-video safety', () => {
  const dock = fs.readFileSync(path.join(__dirname, '../src-v2/components/LibTvDock.tsx'), 'utf8');
  assert.ok(dock.includes('api.apiUiRecover'), 'LibTvDock must call api.apiUiRecover for async provider polling/recovery');
  assert.ok(dock.includes('onDraftRef.current(nodeId, inputDirtyRef.current)'), 'LibTvDock must clean up ephemeral prompt draft on unmount');
  assert.ok(!dock.includes('api.draft(false)'), 'LibTvDock must not clobber global viewDraft with raw api.draft(false)');
  assert.ok(dock.includes('handleRebindStaleEdges'), 'LibTvDock must offer stale-edge rebind');

  const app = fs.readFileSync(path.join(__dirname, '../src-v2/App.tsx'), 'utf8');
  assert.ok(!app.includes("if (operation.type === 'run.start')"), 'src-v2/App.tsx must not hijack local mock run.start into paid byteplusPrepare');

  const vi = fs.readFileSync(path.join(__dirname, '../src/VideoInspector.tsx'), 'utf8');
  assert.ok(vi.includes("r.mode==='provider-video'"), 'VideoInspector must handle provider-video runs');
  assert.ok(vi.includes('r.snapshot.capability?.plan?.executionEnvironment'), 'VideoInspector must guard optional capability.plan');

  const c6 = fs.readFileSync(path.join(__dirname, '../desktop/c6-main.cjs'), 'utf8');
  assert.ok(c6.includes('providerPublishQueue'), 'c6-main must serialize concurrent provider publishes');
});
