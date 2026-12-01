'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const { UnifiedRepository } = require('../desktop/unified-repository.cjs');
const { CanvasRepository } = require('../desktop/unified-canvas-repository.cjs');
const { CanvasService } = require('../desktop/service-v3.cjs');
const { extractFirstFrame } = require('../desktop/video-frame-extract.cjs');
const { ACTIONS } = require('../desktop/workbench-operations.cjs');
const { hash } = require('../desktop/media.cjs');

const uid = p => p + '-' + crypto.randomUUID();

function makeTempDir(tag) {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `aicg-v12-frame0-${tag}-`));
}

async function resolveSystemFfmpeg() {
  const candidates = [
    path.join(__dirname, '..', 'tools', 'ffmpeg', 'ffmpeg.exe'),
    'ffmpeg'
  ];
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['-version'], { windowsHide: true, timeout: 5000 });
      return bin;
    } catch {}
  }
  return null;
}

function readPngDimensions(buf) {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('V1.2-C7 registers media.extract_first_frame in WorkbenchOperations and extracts real frame-0 PNG with provenance & idempotency', async t => {
  assert.ok(ACTIONS['media.extract_first_frame'], 'media.extract_first_frame missing from ACTIONS');
  assert.equal(ACTIONS['media.extract_first_frame'].write, true);
  assert.equal(ACTIONS['media.extract_first_frame'].channel, 'media:extract-first-frame');

  const ffmpegBin = await resolveSystemFfmpeg();
  if (!ffmpegBin) {
    t.skip('ffmpeg binary unavailable in current environment');
    return;
  }

  const core = await import('../shared/core.mjs');
  const dir = makeTempDir('extract');
  const repo = new UnifiedRepository(dir);

  try {
    repo.open();
    const pid = uid('project');
    const g = core.emptyGraph(uid);
    g.projectId = pid;
    g.name = 'Frame 0 Extract Test';

    // Synthesize a real 2s 854x480 H.264 MP4 inside the isolated temp directory via ffmpeg
    const sourceMp4Path = path.join(dir, 'sample-854x480.mp4');
    await execFileAsync(
      ffmpegBin,
      ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=854x480:rate=24:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', sourceMp4Path],
      { windowsHide: true, timeout: 30_000 }
    );

    const mp4Stat = fs.statSync(sourceMp4Path);
    const mp4Buf = fs.readFileSync(sourceMp4Path);
    const mp4Sha = hash(mp4Buf);
    const mp4Meta = {
      type: 'video',
      mime: 'video/mp4',
      ext: '.mp4',
      size: mp4Stat.size,
      sha256: mp4Sha,
      width: 854,
      height: 480,
      durationMs: 5000,
      fps: 24,
      codec: 'h264',
      pixelFormat: 'yuv420p',
      audioCodec: null,
      name: 'Previz Clay 480p.mp4'
    };
    await repo.putFile(sourceMp4Path, mp4Meta);

    const videoAssetId = uid('asset');
    const videoMediaId = uid('media');
    g.mediaVersions[videoMediaId] = { ...mp4Meta, assetId: videoAssetId };
    const videoNode = core.newNode('asset.video', 'Previz Clay 480p', { x: 100, y: 120 }, uid);
    videoNode.payload = { assetId: videoAssetId, mediaVersionId: videoMediaId };
    g.nodes.push(videoNode);

    // Also add a text node to verify non-video rejection
    const textNode = core.newNode('text', 'Prompt Note', { x: 100, y: 520 }, uid);
    const tid = uid('text');
    g.textVersions[tid] = { sourceNodeId: textNode.id, sourceContentRevision: 1, encoding: 'utf-8', text: 'hello', utf8Sha256: hash('hello'), byteLength: 5 };
    textNode.payload = { currentTextVersionId: tid };
    g.nodes.push(textNode);

    g.revision = 1;
    core.assignCodes(g);
    core.validateGraph(g);

    const data = {
      schemaVersion: 7,
      libraryId: repo.identity.libraryId,
      editRevision: 1,
      media: { [mp4Sha]: { sha256: mp4Sha, size: mp4Stat.size, mime: 'video/mp4' } },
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

    let service;
    const host = {
      root: dir,
      repo,
      data,
      core,
      activeProjectId: pid,
      savedRevision: 0,
      isDirty: () => true,
      active: () => service
    };

    service = new CanvasService(dir);
    service.host = host;
    service.repo = new CanvasRepository(host, pid);
    await service.repo.init();
    service.core = core;
    service.graph = g;
    service.journal = path.join(service.repo.root, 'command-audit.jsonl');

    // Use real PNG header & sha256 verification inside staging so this test runs cleanly without pinned tools/ffmpeg in dev checkout
    service.prepare = async file => {
      const token = uid('stage');
      const ext = path.extname(file).toLowerCase();
      const temp = path.join(service.repo.staging, token + ext);
      await fsp.copyFile(file, temp);
      const buf = await fsp.readFile(temp);
      const dims = readPngDimensions(buf);
      const meta = { type: 'image', mime: 'image/png', ext: '.png', size: buf.length, sha256: hash(buf), width: dims.width, height: dims.height };
      service.stages.set(token, { temp, meta, name: path.basename(file) });
      return { token, name: path.basename(file), metadata: meta, previewUrl: 'canvas://preview/' + token };
    };
    service.applyProposal = async (envelope, stages, context, guard) => {
      service.requireWritable();
      guard();
      if (service.graph.revision !== envelope.expectedRevision) {
        throw Object.assign(new Error('REVISION_CONFLICT'), { code: 'REVISION_CONFLICT' });
      }
      service.verifyGraph(service.core.mutate(service.graph, envelope.operation, { uid: context.makeUid(), hash }).graph);
      for (const st of stages) {
        const dest = service.repo.contentPath(st.meta);
        if (!fs.existsSync(dest)) await host.repo.putFile(st.temp, st.meta);
        service.checkMediaBytes(st.meta);
        data.media[st.meta.sha256] = { sha256: st.meta.sha256, size: st.meta.size, mime: st.meta.mime };
      }
      guard();
      service.commandContext = context;
      try {
        return service.command(envelope);
      } finally {
        service.commandContext = null;
      }
    };

    const runFfmpeg = args => execFileAsync(ffmpegBin, args, { windowsHide: true, timeout: 30_000 });

    // 1. Non-video target node rejects with FRAME_EXTRACT_TARGET
    await assert.rejects(
      () => extractFirstFrame(host, { projectId: pid, graphId: g.graphId, nodeId: textNode.id, expectedRevision: 1, requestId: uid('bad-kind') }, { runFfmpeg }),
      { code: 'FRAME_EXTRACT_TARGET' }
    );

    // 2. Stale revision rejects with REVISION_CONFLICT
    await assert.rejects(
      () => extractFirstFrame(host, { projectId: pid, graphId: g.graphId, nodeId: videoNode.id, expectedRevision: 0, requestId: uid('stale') }, { runFfmpeg }),
      { code: 'REVISION_CONFLICT' }
    );

    // 3. Extract frame 0 from real MP4
    const reqId = uid('frame0');
    const extracted = await extractFirstFrame(
      host,
      { projectId: pid, graphId: g.graphId, nodeId: videoNode.id, expectedRevision: 1, requestId: reqId },
      { runFfmpeg }
    );
    assert.equal(extracted.duplicate, false);
    assert.equal(extracted.width, 854);
    assert.equal(extracted.height, 480);
    assert.equal(extracted.sourceNodeId, videoNode.id);
    assert.ok(extracted.nodeId);

    const createdNode = service.graph.nodes.find(n => n.id === extracted.nodeId);
    assert.equal(createdNode.kind, 'asset.image');
    assert.ok(createdNode.position.x > videoNode.position.x, 'Extracted image node should be placed to the right of the source video');

    // Verify real PNG bytes persisted on disk match sha256
    const storedPng = fs.readFileSync(service.repo.contentPath(service.graph.mediaVersions[extracted.mediaVersionId]));
    assert.equal(hash(storedPng), extracted.sha256);
    assert.deepEqual(readPngDimensions(storedPng), { width: 854, height: 480 });

    // Verify originLinks provenance
    const link = data.business.canvasSection.originLinks[pid][extracted.nodeId];
    assert.equal(link.kind, 'video-first-frame');
    assert.equal(link.sourceNodeId, videoNode.id);
    assert.equal(link.sourceMediaVersionId, videoMediaId);
    assert.equal(link.sourceSha256, mp4Sha);
    assert.equal(link.frameIndex, 0);
    assert.equal(link.extractedSha256, extracted.sha256);

    // 4. Idempotent replay with identical requestId returns duplicate=true without adding another node
    const countBefore = service.graph.nodes.length;
    const replay = await extractFirstFrame(
      host,
      { projectId: pid, graphId: g.graphId, nodeId: videoNode.id, expectedRevision: 1, requestId: reqId },
      { runFfmpeg }
    );
    assert.equal(replay.duplicate, true);
    assert.equal(replay.nodeId, extracted.nodeId);
    assert.equal(service.graph.nodes.length, countBefore);

    // 5. Conflicting requestId on different node rejects with IDEMPOTENCY_CONFLICT
    await assert.rejects(
      () => extractFirstFrame(host, { projectId: pid, graphId: g.graphId, nodeId: textNode.id, expectedRevision: 1, requestId: reqId }, { runFfmpeg }),
      { code: 'IDEMPOTENCY_CONFLICT' }
    );

    // 6. Save to C7 SQLite and reopen verbatim (including originLinks)
    data.business.canvasSection.graphs[pid] = service.graph;
    await repo.save({ id: uid('save-frame0'), expectedRevision: 0, data, scope: pid });
    repo.close();

    const reopened = new UnifiedRepository(dir);
    try {
      const loaded = reopened.open();
      assert.equal(loaded.data.business.canvasSection.originLinks[pid][extracted.nodeId].kind, 'video-first-frame');
      assert.equal(loaded.data.business.canvasSection.graphs[pid].nodes.find(n => n.id === extracted.nodeId).kind, 'asset.image');
    } finally {
      reopened.close();
    }
  } finally {
    try { repo.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
