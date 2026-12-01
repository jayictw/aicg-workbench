'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const { UnifiedRepository } = require('../desktop/unified-repository.cjs');
const { CanvasRepository } = require('../desktop/unified-canvas-repository.cjs');
const { CanvasService } = require('../desktop/service-v3.cjs');
const { CanvasContext } = require('../desktop/canvas-context.cjs');
const { R3Broker, R3_TOOLS } = require('../desktop/r3-broker.cjs');
const { DROPOFF_TOOLS, validateDropoffFilename } = require('../desktop/agent-dropoff.cjs');
const { tools: mcpTools, validate: mcpValidate } = require('../desktop/mcp/contracts.cjs');
const { hash } = require('../desktop/media.cjs');
const secretPolicy = require('../desktop/secret-policy.cjs');

const uid = p => p + '-' + crypto.randomUUID();

function makeTempDir(tag) {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `aicg-v12-dropoff-${tag}-`));
}

function makeTinyPng(w = 64, h = 64) {
  function crc32(buf) {
    let c = 0xffffffff;
    for (const b of buf) {
      c ^= b;
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, c]);
  }
  const raw = Buffer.alloc((1 + w * 4) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (1 + w * 4) + 1 + x * 4;
      raw[o] = 180; raw[o + 1] = 190; raw[o + 2] = 200; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function makeFakeMp4(tag = 'ok', extraBytes = 2048) {
  const ftyp = Buffer.from([
    0x00, 0x00, 0x00, 0x18,
    0x66, 0x74, 0x79, 0x70, // ftyp
    0x69, 0x73, 0x6f, 0x6d, // isom
    0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d,
    0x61, 0x76, 0x63, 0x31
  ]);
  const body = Buffer.alloc(extraBytes, 0x20);
  Buffer.from(`SYNTHETIC-MP4-${tag}`, 'utf8').copy(body, 0);
  return Buffer.concat([ftyp, body]);
}

async function createBrokerFixture({ metaBySha = new Map() } = {}) {
  const core = await import('../shared/core.mjs');
  const dir = makeTempDir('broker');
  const repo = new UnifiedRepository(dir);
  repo.open();
  const pid = uid('project');
  const g = core.emptyGraph(uid);
  g.projectId = pid;
  g.name = 'V1.2 Dropoff Video Canvas';
  const data = {
    schemaVersion: 7,
    libraryId: repo.identity.libraryId,
    editRevision: 0,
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

  let service;
  const host = {
    root: dir,
    repo,
    data,
    core,
    activeProjectId: pid,
    savedRevision: 0,
    options: {},
    isDirty: () => true,
    refresh: () => {},
    assertContentWritable: () => {},
    graphCommit: () => null,
    read: () => ({ ...service.read(), c5: { compositions: {} } }),
    active: () => service,
    services: new Map()
  };

  service = new CanvasService(dir);
  service.host = host;
  service.repo = new CanvasRepository(host, pid);
  await service.repo.init();
  service.core = core;
  service.graph = g;
  service.journal = path.join(service.repo.root, 'command-audit.jsonl');
  host.services.set(pid, service);

  // Override prepare/applyProposal inspect ONLY for synthetic test bytes when ffmpeg pin is absent in dev checkout
  const origApply = service.applyProposal.bind(service);
  service.prepare = async file => {
    const token = uid('stage');
    const ext = path.extname(file).toLowerCase();
    const temp = path.join(service.repo.staging, token + ext);
    await fsp.copyFile(file, temp);
    const buf = await fsp.readFile(temp);
    const sha256 = hash(buf);
    const injected = metaBySha.get(sha256);
    if (!injected) {
      await fsp.unlink(temp).catch(() => {});
      throw Object.assign(new Error('UNREGISTERED_TEST_FIXTURE'), { code: 'MEDIA_DECODE' });
    }
    const meta = { ...injected, size: buf.length, sha256 };
    service.stages.set(token, { temp, meta, name: path.basename(file) });
    return { token, name: path.basename(file), metadata: meta, previewUrl: 'canvas://preview/' + token };
  };
  service.applyProposal = async (envelope, stages, context, guard) => {
    // Copy verified stage files into content-addressed store cleanly, then invoke canonical command
    service.requireWritable();
    guard();
    if (service.graph.revision !== envelope.expectedRevision) {
      throw Object.assign(new Error('REVISION_CONFLICT'), { code: 'REVISION_CONFLICT' });
    }
    service.verifyGraph(service.core.mutate(service.graph, envelope.operation, { uid: context.makeUid(), hash }).graph);
    for (const st of stages) {
      const dest = service.repo.contentPath(st.meta);
      if (!fs.existsSync(dest)) {
        await host.repo.putFile(st.temp, st.meta);
      }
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
  void origApply;

  const ctx = new CanvasContext(host);
  const broker = new R3Broker(service, ctx, { engineering: true });
  const session = uid('session');
  broker.connect(session, Date.now() + 3600_000);
  broker.grant({ proposalPermission: true });

  const args = extra => ({ scope: broker.scope.handle, projectId: pid, graphId: g.graphId, ...extra });
  const call = (name, extra = {}) => broker.query(session, name, name === 'session_info' ? {} : args(extra));

  return {
    dir, repo, host, service, ctx, broker, session, pid, g, data, args, call,
    close: () => {
      try { broker.disconnect(); } catch {}
      try { repo.close(); } catch {}
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

test('V1.2-C5 evaluateV2VCompatibility enforces exact Seedance 2.5 geometry, FPS, duration, and 200 MB cloud bounds', async () => {
  const { evaluateV2VCompatibility } = await import('../shared/v2v-compatibility.mjs');

  // 16:9 480p legal 854x480 (409,920 px >= 407,696)
  const ok480 = evaluateV2VCompatibility({ width: 854, height: 480, fps: 24, durationMs: 5000, codec: 'h264', pixelFormat: 'yuv420p', size: 2_000_000, mime: 'video/mp4' });
  assert.equal(ok480.byteplusSeedance25.ready, true);
  assert.equal(ok480.byteplusSeedance25.editReady, true);
  assert.equal(ok480.byteplusSeedance25.issues.length, 0);
  assert.equal(ok480.byteplusSeedance25.pixels, 409920);

  // 3s video: reference ready, edit NOT ready (edit requires >= 4s)
  const short3s = evaluateV2VCompatibility({ width: 1280, height: 720, fps: 24, durationMs: 3000, codec: 'h264', pixelFormat: 'yuv420p', size: 3_000_000, mime: 'video/mp4' });
  assert.equal(short3s.byteplusSeedance25.ready, true);
  assert.equal(short3s.byteplusSeedance25.editReady, false);

  // 848x480 = 407,040 px < 407,696 px -> BP_MEDIA_GEOMETRY with 854x480 fix hint
  const bad848 = evaluateV2VCompatibility({ width: 848, height: 480, fps: 24, durationMs: 5000, codec: 'h264', pixelFormat: 'yuv420p', size: 2_000_000, mime: 'video/mp4' });
  assert.equal(bad848.byteplusSeedance25.ready, false);
  assert.ok(bad848.byteplusSeedance25.issues.some(i => i.code === 'BP_MEDIA_GEOMETRY' && i.fix.includes('854x480')));

  // 640x480 -> BP_MEDIA_GEOMETRY
  const bad640 = evaluateV2VCompatibility({ width: 640, height: 480, fps: 24, durationMs: 5000, codec: 'h264', pixelFormat: 'yuv420p', size: 1_500_000, mime: 'video/mp4' });
  assert.equal(bad640.byteplusSeedance25.ready, false);
  assert.ok(bad640.byteplusSeedance25.issues.some(i => i.code === 'BP_MEDIA_GEOMETRY'));

  // 250 MiB local MP4 (valid for 512 MiB local import, exceeds 200 MB cloud limit)
  const bigCloud = evaluateV2VCompatibility({ width: 1280, height: 720, fps: 24, durationMs: 5000, codec: 'h264', pixelFormat: 'yuv420p', size: 250 * 1024 * 1024, mime: 'video/mp4' });
  assert.equal(bigCloud.byteplusSeedance25.ready, false);
  assert.ok(bigCloud.byteplusSeedance25.issues.some(i => i.code === 'BP_MEDIA_BYTES'));

  // Low FPS & short duration
  const badFpsDur = evaluateV2VCompatibility({ width: 1280, height: 720, fps: 15, durationMs: 1500, codec: 'h264', pixelFormat: 'yuv420p', size: 1_000_000, mime: 'video/mp4' });
  assert.equal(badFpsDur.byteplusSeedance25.ready, false);
  assert.ok(badFpsDur.byteplusSeedance25.issues.some(i => i.code === 'BP_MEDIA_FPS'));
  assert.ok(badFpsDur.byteplusSeedance25.issues.some(i => i.code === 'BP_MEDIA_DURATION'));
});

test('V1.2-C6 MCP catalogue exposes dropoff tools with strict schema, filename sanitization, and 128KiB upload_chunk', async () => {
  for (const name of DROPOFF_TOOLS) {
    assert.ok(R3_TOOLS.includes(name), `${name} missing from R3_TOOLS`);
    const spec = mcpTools.find(t => t.name === name);
    assert.ok(spec, `${name} missing from contracts tools`);
    assert.equal(spec.annotations.readOnlyHint, name === 'canvas_dropoff_info');
  }

  // Reject path traversal, subdirectories, hidden dot files, Windows reserved names, unsupported extensions
  for (const bad of ['../escape.mp4', 'sub/video.mp4', 'sub\\video.mp4', '.hidden.mp4', 'CON.mp4', 'nul.png', 'shot..01.mp4', 'script.exe', 'notes.txt']) {
    assert.throws(() => validateDropoffFilename(bad), e => ['MCP_DROPOFF_FILENAME', 'MCP_UPLOAD_FORMAT'].includes(e.code), `Expected reject for ${bad}`);
  }
  assert.equal(validateDropoffFilename('shot01_clay_854x480.mp4').ext, '.mp4');
  assert.equal(validateDropoffFilename('镜头01_首帧.png').ext, '.png');

  // Verify 128 KiB single upload_chunk passes schema & broker (vs old 6 KiB limit), and 128 KiB + 1 rejects
  const bigChunk = Buffer.alloc(131072, 0x55);
  const f = await createBrokerFixture();
  try {
    const info = await f.call('session_info');
    assert.equal(info.agentDropoff.available, true);
    assert.equal(info.agentDropoff.maxVideoBytes, 512 * 1024 * 1024);

    const begun = await f.call('upload_begin', {
      requestId: uid('up128'),
      name: 'chunk128k.mp4',
      size: bigChunk.length,
      sha256: hash(bigChunk),
      mime: 'video/mp4',
      source: 'codex-attachment'
    });
    const chunked = await f.call('upload_chunk', {
      uploadId: begun.uploadId,
      index: 0,
      base64: bigChunk.toString('base64')
    });
    assert.equal(chunked.received, 131072);

    // 131073 bytes (exact boundary + 1) rejects inside broker with MCP_UPLOAD_CHUNK
    await assert.rejects(() => f.call('upload_chunk', {
      uploadId: begun.uploadId,
      index: 1,
      base64: Buffer.alloc(131073, 0x55).toString('base64')
    }), { code: 'MCP_UPLOAD_CHUNK' });

    // 131074 bytes (base64 174768 > 174764) rejects right at contracts schema with MCP_SCHEMA
    assert.throws(() => mcpValidate('upload_chunk', f.args({
      uploadId: begun.uploadId,
      index: 1,
      base64: Buffer.alloc(131074, 0x55).toString('base64')
    })), /MCP_SCHEMA/);
  } finally {
    f.close();
  }
});

test('V1.2-C6 controlled dropoff stages MP4 + frame0 PNG, reports V2V compatibility, imports atomically with previzMeta, wires VIDEO_REFERENCE, and cleans up', async () => {
  const mp4Ok = makeFakeMp4('clay-854x480', 4096);
  const mp4Low = makeFakeMp4('low-848x480', 4096);
  const pngFrame0 = makeTinyPng(854, 480);

  const metaBySha = new Map([
    [hash(mp4Ok), { type: 'video', mime: 'video/mp4', ext: '.mp4', width: 854, height: 480, durationMs: 5000, fps: 24, codec: 'h264', pixelFormat: 'yuv420p', audioCodec: null }],
    [hash(mp4Low), { type: 'video', mime: 'video/mp4', ext: '.mp4', width: 848, height: 480, durationMs: 5000, fps: 24, codec: 'h264', pixelFormat: 'yuv420p', audioCodec: null }],
    [hash(pngFrame0), { type: 'image', mime: 'image/png', ext: '.png', width: 854, height: 480 }]
  ]);

  const f = await createBrokerFixture({ metaBySha });
  try {
    // 1. Discover session-scoped dropoff directory (path preserved, not redacted)
    const info = await f.call('canvas_dropoff_info');
    assert.ok(path.isAbsolute(info.dropoffDir));
    assert.ok(!info.dropoffDir.includes('[REDACTED_PATH]'));
    assert.equal(info.seedance25Guidance.minPixels, 407696);
    assert.equal(info.seedance25Guidance.recommended480p16x9, '854x480');

    // 2. Security negative tests on canvas_dropoff_stage
    await assert.rejects(
      () => f.call('canvas_dropoff_stage', { requestId: uid('miss'), filename: 'missing.mp4', sha256: 'a'.repeat(64), size: 100, mime: 'video/mp4' }),
      { code: 'MCP_DROPOFF_NOT_FOUND' }
    );

    // Path traversal blocked at schema level
    await assert.rejects(
      () => f.call('canvas_dropoff_stage', { requestId: uid('trav'), filename: '../escape.mp4', sha256: 'a'.repeat(64), size: 100, mime: 'video/mp4' }),
      /MCP_SCHEMA/
    );

    // Directory posing as file rejected
    const fakeDir = path.join(info.dropoffDir, 'dir_as_file.mp4');
    fs.mkdirSync(fakeDir);
    await assert.rejects(
      () => f.call('canvas_dropoff_stage', { requestId: uid('dir'), filename: 'dir_as_file.mp4', sha256: 'a'.repeat(64), size: 100, mime: 'video/mp4' }),
      { code: 'MCP_DROPOFF_UNSAFE' }
    );
    fs.rmdirSync(fakeDir);

    // Embedded secret rejected by streaming secretPolicy.assertSafeFile
    const secretVal = 'SYNTHETIC-DROPOFF-SECRET-TOKEN-88412';
    secretPolicy.register(secretVal);
    const badSecretBuf = makeFakeMp4(secretVal, 2048);
    fs.writeFileSync(path.join(info.dropoffDir, 'leak.mp4'), badSecretBuf);
    await assert.rejects(
      () => f.call('canvas_dropoff_stage', { requestId: uid('sec'), filename: 'leak.mp4', sha256: hash(badSecretBuf), size: badSecretBuf.length, mime: 'video/mp4' }),
      { code: 'SENSITIVE_OUTPUT_BLOCKED' }
    );

    // 3. Stage an under-res 848x480 MP4 -> stages cleanly but flags BP_MEDIA_GEOMETRY in v2vCompatibility
    fs.writeFileSync(path.join(info.dropoffDir, 'low_848x480.mp4'), mp4Low);
    const stagedLow = await f.call('canvas_dropoff_stage', {
      requestId: uid('low'),
      filename: 'low_848x480.mp4',
      sha256: hash(mp4Low),
      size: mp4Low.length,
      mime: 'video/mp4'
    });
    assert.equal(stagedLow.status, 'ready');
    assert.equal(stagedLow.v2vCompatibility.byteplusSeedance25.ready, false);
    assert.ok(stagedLow.v2vCompatibility.byteplusSeedance25.issues.some(i => i.code === 'BP_MEDIA_GEOMETRY'));
    await f.call('upload_cancel', { uploadId: stagedLow.uploadId });

    // 4. Stage valid 854x480 MP4 + frame0 PNG with idempotency check
    const mp4Path = path.join(info.dropoffDir, 'shot01_clay_854x480.mp4');
    const pngPath = path.join(info.dropoffDir, 'shot01_frame0.png');
    fs.writeFileSync(mp4Path, mp4Ok);
    fs.writeFileSync(pngPath, pngFrame0);

    const mp4ReqId = uid('stage-mp4');
    const stagedMp4 = await f.call('canvas_dropoff_stage', {
      requestId: mp4ReqId,
      filename: 'shot01_clay_854x480.mp4',
      sha256: hash(mp4Ok),
      size: mp4Ok.length,
      mime: 'video/mp4'
    });
    assert.equal(stagedMp4.status, 'ready');
    assert.equal(stagedMp4.provision, 'session-scoped-dropoff');
    assert.equal(stagedMp4.v2vCompatibility.byteplusSeedance25.ready, true);

    // Idempotent replay returns identical uploadId; conflict throws MCP_IDEMPOTENCY_CONFLICT
    const replayMp4 = await f.call('canvas_dropoff_stage', {
      requestId: mp4ReqId,
      filename: 'shot01_clay_854x480.mp4',
      sha256: hash(mp4Ok),
      size: mp4Ok.length,
      mime: 'video/mp4'
    });
    assert.equal(replayMp4.uploadId, stagedMp4.uploadId);
    await assert.rejects(
      () => f.call('canvas_dropoff_stage', {
        requestId: mp4ReqId,
        filename: 'shot01_frame0.png',
        sha256: hash(pngFrame0),
        size: pngFrame0.length,
        mime: 'image/png'
      }),
      { code: 'MCP_IDEMPOTENCY_CONFLICT' }
    );

    const stagedPng = await f.call('canvas_dropoff_stage', {
      requestId: uid('stage-png'),
      filename: 'shot01_frame0.png',
      sha256: hash(pngFrame0),
      size: pngFrame0.length,
      mime: 'image/png'
    });
    assert.equal(stagedPng.status, 'ready');

    // 5. Read canvas snapshot & atomically import BOTH MP4 (with previzMeta) + frame0 PNG + create video task
    const snap1 = await f.call('canvas_context_read', { target: { canvas: true }, limit: 10 });
    const exec1 = await f.call('canvas_context_execute', {
      snapshotId: snap1.snapshotId,
      requestId: uid('import-pair'),
      summary: 'Import Blender previz MP4 and frame-0 PNG into canvas',
      changes: [
        {
          type: 'import_uploads',
          items: [
            {
              uploadId: stagedMp4.uploadId,
              classification: 'scene',
              label: 'Street Previz Clay',
              previzMeta: { generator: 'blender-previz', appearance: 'S1_clay', promptSummary: 'Colonnade tracking walk-through' }
            },
            {
              uploadId: stagedPng.uploadId,
              classification: 'scene',
              label: 'Street Frame0 Ref'
            }
          ]
        },
        {
          type: 'create_node',
          kind: 'generate.video',
          label: 'Seedance 2.5 Shot 01',
          text: 'Photorealistic golden-hour rain-wet stone colonnade tracking shot'
        }
      ]
    });
    assert.equal(exec1.status, 'applied');

    const videoAsset = f.service.graph.nodes.find(n => n.kind === 'asset.video');
    const imageAsset = f.service.graph.nodes.find(n => n.kind === 'asset.image');
    const videoTask = f.service.graph.nodes.find(n => n.kind === 'generate.video');
    assert.ok(videoAsset && imageAsset && videoTask);
    assert.equal(videoAsset.importSource.kind, 'agent-video');
    assert.equal(videoAsset.importSource.previzMeta.generator, 'blender-previz');
    assert.equal(videoAsset.importSource.previzMeta.appearance, 'S1_clay');
    assert.equal(imageAsset.importSource.kind, 'agent-image');

    // Consumed dropoff files were automatically cleaned up
    assert.equal(fs.existsSync(mp4Path), false);
    assert.equal(fs.existsSync(pngPath), false);

    // 6. Wire imported MP4 + frame-0 PNG into Seedance 2.5 VIDEO_REFERENCE hybrid selection
    const snap2 = await f.call('canvas_context_read', { target: { canvas: true }, limit: 10 });
    const exec2 = await f.call('canvas_context_execute', {
      snapshotId: snap2.snapshotId,
      requestId: uid('wire-v2v'),
      summary: 'Bind previz video and frame0 image to Seedance 2.5 VIDEO_REFERENCE',
      changes: [
        {
          type: 'video_selection',
          nodeId: videoTask.id,
          selection: {
            version: 1,
            mode: 'VIDEO_REFERENCE',
            operation: 'reference',
            selections: [
              {
                assetNodeId: videoAsset.id,
                mediaVersionId: videoAsset.payload.mediaVersionId,
                contentSha256: hash(mp4Ok),
                role: 'REFERENCE_VIDEO',
                sequenceIndex: 0
              },
              {
                assetNodeId: imageAsset.id,
                mediaVersionId: imageAsset.payload.mediaVersionId,
                contentSha256: hash(pngFrame0),
                role: 'REFERENCE_IMAGE',
                sequenceIndex: 1
              }
            ],
            parameters: { duration: 5, ratio: '16:9', resolution: '720p' }
          }
        }
      ]
    });
    assert.equal(exec2.status, 'applied');

    // 7. Persist to C7 SQLite and reopen verbatim
    f.data.business.canvasSection.graphs[f.pid] = f.service.graph;
    f.data.editRevision++;
    await f.repo.save({ id: uid('save-c7'), expectedRevision: 0, data: f.data, scope: f.pid });
    f.repo.close();

    const reopened = new UnifiedRepository(f.dir);
    try {
      const loaded = reopened.open();
      const loadedGraph = loaded.data.business.canvasSection.graphs[f.pid];
      const loadedVideo = loadedGraph.nodes.find(n => n.kind === 'asset.video');
      assert.equal(loadedVideo.importSource.kind, 'agent-video');
      assert.equal(loadedVideo.importSource.previzMeta.appearance, 'S1_clay');
    } finally {
      reopened.close();
    }

    // 8. Leftover unconsumed file in dropoffDir is purged when session disconnects
    const leftover = path.join(info.dropoffDir, 'leftover.mp4');
    fs.writeFileSync(leftover, mp4Ok);
    f.broker.disconnect();
    assert.equal(fs.existsSync(leftover), false);
  } finally {
    f.close();
  }
});
