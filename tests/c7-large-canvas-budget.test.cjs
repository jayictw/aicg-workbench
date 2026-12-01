'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const { UnifiedRepository } = require('../desktop/unified-repository.cjs');
const { FORMATS, hashFile, hash } = require('../desktop/media.cjs');
const secretPolicy = require('../desktop/secret-policy.cjs');
const { compactStudioReceipts, MAX_FULL_STUDIO_RECEIPTS } = require('../desktop/studio-service.cjs');
const c7 = require('../desktop/c7-schema.cjs');

const uid = p => p + '-' + crypto.randomUUID();

function makeTempDir(tag) {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `aicg-c7-budget-${tag}-`));
}

test('V1.2-C1 limits: MP4 import allows 512 MiB, images 64 MiB, streaming hashFile & assertSafeFile catch boundary secrets', async () => {
  assert.equal(FORMATS['.mp4'][2], 512);
  assert.equal(FORMATS['.png'][2], 64);
  assert.equal(FORMATS['.jpg'][2], 64);
  assert.equal(FORMATS['.webp'][2], 64);

  const dir = makeTempDir('stream');
  try {
    const cleanFile = path.join(dir, 'clean.bin');
    const cleanBuf = crypto.randomBytes(150 * 1024);
    fs.writeFileSync(cleanFile, cleanBuf);
    const h = await hashFile(cleanFile);
    assert.equal(h.size, cleanBuf.length);
    assert.equal(h.sha256, hash(cleanBuf));
    assert.equal(secretPolicy.assertSafeFile(cleanFile), true);

    // Place a registered secret straddling the exact 64 KiB chunk boundary (65536 - 8)
    const token = 'SYNTHETIC-C7-BOUNDARY-SECRET-99812';
    secretPolicy.register(token);
    const badFile = path.join(dir, 'boundary-secret.bin');
    const badBuf = Buffer.alloc(140 * 1024, 0x41);
    Buffer.from(token, 'utf8').copy(badBuf, 65536 - 8);
    fs.writeFileSync(badFile, badBuf);
    assert.throws(() => secretPolicy.assertSafeFile(badFile), { code: 'SENSITIVE_OUTPUT_BLOCKED' });

    // assertSafeRow catches secrets in individual dirty rows
    assert.throws(() => secretPolicy.assertSafeRow({ label: 'ok', text: token }), { code: 'SENSITIVE_OUTPUT_BLOCKED' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('C7 breaks legacy 8 MiB graph & 32 MiB library walls without monolithic JSON.stringify or secret-policy overflow', async () => {
  const core = await import('../shared/core.mjs');
  const dir = makeTempDir('large');
  const repo = new UnifiedRepository(dir);
  try {
    repo.open();
    const pid = uid('project');
    const g = core.emptyGraph(uid);
    g.projectId = pid;
    g.name = 'Oversized 36MiB+ C7 Stress Canvas';

    // Build 1,300 prompt nodes × ~30 KiB UTF-8 text = ~39 MiB single-canvas metadata!
    // Previously blocked at 8 MiB (core.mjs & unified-service.cjs) AND 32 MiB (unified-repository.cjs & secret-policy.cjs).
    const payloadChunk = 'A'.repeat(30000);
    for (let i = 0; i < 1300; i++) {
      const n = core.newNode('prompt', `Prompt_${String(i).padStart(4, '0')}`, { x: (i % 40) * 320, y: Math.floor(i / 40) * 320 }, uid);
      const tid = uid('text');
      const text = `Shot ${i}: ${payloadChunk}`;
      g.textVersions[tid] = {
        sourceNodeId: n.id,
        sourceContentRevision: 1,
        encoding: 'utf-8',
        text,
        utf8Sha256: hash(text),
        byteLength: Buffer.byteLength(text, 'utf8')
      };
      n.payload = { currentTextVersionId: tid };
      g.nodes.push(n);
    }
    g.revision = 1;
    core.assignCodes(g);
    core.validateGraph(g); // Must NOT throw GRAPH_SIZE at 8 MiB!

    const data = {
      schemaVersion: 6,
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

    const sqliteBefore = fs.statSync(path.join(dir, 'work.sqlite')).size;
    const saved = await repo.save({ id: uid('save-large'), expectedRevision: 0, data, scope: pid });
    assert.equal(saved.revision, 1);
    const sqliteAfter = fs.statSync(path.join(dir, 'work.sqlite')).size;
    assert.ok(sqliteAfter > 35 * 1024 * 1024, `Expected >35 MiB C7 database on disk, got ${sqliteAfter} bytes (was ${sqliteBefore})`);

    // Now edit ONLY 1 single prompt node and verify Dirty-Row write is ultra-fast & skips >2500 rows
    const t0 = performance.now();
    const data2 = { ...data, editRevision: 2 };
    g.nodes[0] = { ...g.nodes[0], label: 'Fast Dirty Edit On 39MiB Canvas' };
    g.revision = 2;
    const saved2 = await repo.save({ id: uid('save-delta'), expectedRevision: 1, data: data2, scope: pid });
    const elapsedMs = performance.now() - t0;
    assert.equal(saved2.revision, 2);
    assert.ok(repo.lastSaveStats.skippedRows >= 2500, `Expected >=2500 skipped rows, got ${JSON.stringify(repo.lastSaveStats)}`);
    assert.ok(repo.lastSaveStats.writtenRows <= 5, `Expected <=5 dirty rows written, got ${JSON.stringify(repo.lastSaveStats)}`);
    assert.ok(elapsedMs < 15000, `Expected fast incremental save, took ${Math.round(elapsedMs)}ms`);

    // Reopen and verify exact streaming digest matches
    const expectedDigest = c7.computeStreamingLibraryDigest(data2);
    repo.close();
    const reopened = new UnifiedRepository(dir);
    try {
      const r = reopened.open();
      assert.equal(r.revision, 2);
      assert.equal(r.data.business.canvasSection.graphs[pid].nodes.length, 1300);
      assert.equal(r.data.business.canvasSection.graphs[pid].nodes[0].label, 'Fast Dirty Edit On 39MiB Canvas');
      assert.equal(c7.computeStreamingLibraryDigest(r.data), expectedDigest);
    } finally {
      reopened.close();
    }
  } finally {
    try { repo.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('V1.2-C4 studio receipt rolling compaction keeps latest 50 full undoable receipts and compacts older while preserving idempotency', () => {
  assert.equal(MAX_FULL_STUDIO_RECEIPTS, 50);
  const pid = 'project-1', sid = 'studio-1';
  let rows = [];
  for (let i = 1; i <= 60; i++) {
    rows.push({
      requestId: `req-${i}`,
      requestHash: hash(`req-${i}`),
      kind: 'apply',
      studioId: sid,
      projectId: pid,
      copyId: 'copy-1',
      baseRevision: i - 1,
      committedRevision: i,
      beforeScene: { version: 3, step: i - 1 },
      afterScene: { version: 3, step: i },
      undoTarget: null,
      at: new Date().toISOString()
    });
    rows = compactStudioReceipts(rows, pid, sid, 50);
  }
  assert.equal(rows.length, 60);
  const compacted = rows.filter(r => r.compacted === true);
  const full = rows.filter(r => !r.compacted);
  assert.equal(compacted.length, 10);
  assert.equal(full.length, 50);

  // Oldest 10 receipts shed beforeScene/afterScene but preserve requestId & requestHash for idempotency
  for (let i = 0; i < 10; i++) {
    assert.equal(rows[i].requestId, `req-${i + 1}`);
    assert.equal(rows[i].requestHash, hash(`req-${i + 1}`));
    assert.equal(rows[i].compacted, true);
    assert.equal(rows[i].beforeScene, undefined);
    assert.equal(rows[i].afterScene, undefined);
  }
  // Newest 50 retain full beforeScene/afterScene for undo
  for (let i = 10; i < 60; i++) {
    assert.equal(rows[i].requestId, `req-${i + 1}`);
    assert.equal(rows[i].compacted, undefined);
    assert.deepEqual(rows[i].afterScene, { version: 3, step: i + 1 });
  }
});

test('V1.2-C4 live StudioService single-source receipts, 50-receipt rolling compaction, STUDIO_UNDO_COMPACTED & C7 persistence', async () => {
  const core = await import('../shared/core.mjs');
  const { StudioService } = require('../desktop/studio-service.cjs');
  const { copyIdForHost } = require('../desktop/copy-identity.cjs');
  const dir = makeTempDir('studio-compact');
  const repo = new UnifiedRepository(dir);
  try {
    repo.open();
    const pid = uid('project');
    const g = core.emptyGraph(uid);
    g.projectId = pid;
    const data = {
      schemaVersion: 6,
      libraryId: repo.identity.libraryId,
      editRevision: 0,
      media: {},
      business: {
        workspace: { stages: {}, projects: [{ id: pid, name: 'Studio Compact', createdAt: 1, updatedAt: 1 }], tasks: [], images: {}, videos: {}, activeImage: null, activeVideo: null, assets: [], entities: [] },
        maps: { receipts: [], latest: [], handoffDigests: [], storyboardAttempts: [], updateAttempts: [] },
        generated: { version: 1, drafts: [], requests: [], results: [] },
        stageWork: [],
        stageDrafts: [],
        ui: { activeProjectId: pid },
        canvasSection: { version: 1, graphs: { [pid]: g }, originLinks: { [pid]: {} }, catalog: {}, legacySnapshots: [], migrationReceipts: [], workspaceReceipts: [] }
      }
    };
    const host = {
      root: dir,
      repo,
      data,
      core,
      activeProjectId: pid,
      isDirty: () => true,
      validateRoot: () => {},
      active: () => ({ graph: g, closed: false, requireWritable: () => {}, checkMediaBytes: () => {} })
    };
    const studio = new StudioService(host, { assets: { read: () => ({ revision: 0 }) } });
    await studio.ready;

    const studioId = 'studio-' + pid;
    const owner = { libraryId: repo.identity.libraryId, copyId: copyIdForHost(host), projectId: pid, graphId: g.graphId };
    const makeScene = step => {
      const base = studio.defaultStage();
      return {
        ...base,
        subject: { kind: 'builtin', id: 'person' },
        camera: { ...base.camera, focalLengthMm: 24 + step }
      };
    };

    const reqIds = [];
    for (let i = 1; i <= 55; i++) {
      const requestId = `apply-step-${i}`;
      reqIds.push(requestId);
      const res = await studio.apply({
        owner,
        studioId,
        requestId,
        expectedSceneRevision: i - 1,
        scene: makeScene(i)
      });
      assert.equal(res.sceneRevision, i);
      assert.equal(res.receipt.requestId, requestId);
    }

    // 1. Single-source storage: canvasStudios must NOT store duplicate history array
    const studioRec = data.business.workspace.canvasStudios[pid][studioId];
    assert.equal(studioRec.history, undefined);
    assert.equal(studioRec.lastReceiptId, 'apply-step-55');
    assert.equal(studioRec.revision, 55);

    // 2. Rolling compaction: 55 receipts total = 5 compacted + 50 full
    const receipts = data.business.workspace.canvasStudioReceipts;
    assert.equal(receipts.length, 55);
    assert.equal(receipts.filter(r => r.compacted === true).length, 5);
    assert.equal(receipts.filter(r => !r.compacted).length, 50);

    // 3. Undoing a compacted early receipt throws STUDIO_UNDO_COMPACTED
    await assert.rejects(
      () => studio.undo({ owner, studioId, requestId: 'undo-compacted-1', expectedSceneRevision: 55, targetRequestId: 'apply-step-1' }),
      { code: 'STUDIO_UNDO_COMPACTED' }
    );

    // 4. Replaying compacted requestId with different payload throws IDEMPOTENCY_CONFLICT
    await assert.rejects(
      () => studio.apply({ owner, studioId, requestId: 'apply-step-1', expectedSceneRevision: 0, scene: makeScene(999) }),
      { code: 'IDEMPOTENCY_CONFLICT' }
    );

    // 5. Replaying compacted requestId with exact original payload succeeds idempotently
    const replay = await studio.apply({ owner, studioId, requestId: 'apply-step-1', expectedSceneRevision: 0, scene: makeScene(1) });
    assert.equal(replay.receipt.requestId, 'apply-step-1');
    assert.equal(replay.receipt.compacted, true);

    // 6. Undoing the latest (non-compacted) receipt succeeds
    const undone = await studio.undo({ owner, studioId, requestId: 'undo-latest-55', expectedSceneRevision: 55, targetRequestId: 'apply-step-55' });
    assert.equal(undone.sceneRevision, 56);
    assert.equal(undone.scene.camera.focalLengthMm, 24 + 54);

    // 7. Persist into C7 SQLite and reopen verbatim
    await repo.save({ id: uid('save-studio'), expectedRevision: 0, data, scope: pid });
    repo.close();
    const reopened = new UnifiedRepository(dir);
    try {
      const loaded = reopened.open();
      const loadedRec = loaded.data.business.workspace.canvasStudios[pid][studioId];
      const loadedReceipts = loaded.data.business.workspace.canvasStudioReceipts;
      assert.equal(loadedRec.history, undefined);
      assert.equal(loadedRec.lastReceiptId, 'undo-latest-55');
      assert.equal(loadedRec.revision, 56);
      assert.equal(loadedReceipts.length, 56);
      assert.equal(loadedReceipts.filter(r => r.compacted === true).length, 6);
      assert.equal(loadedReceipts.filter(r => !r.compacted).length, 50);
    } finally {
      reopened.close();
    }
  } finally {
    try { repo.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
