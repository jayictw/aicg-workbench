'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const { UnifiedRepository, durable, content } = require('../desktop/unified-repository.cjs');
const { hash } = require('../desktop/media.cjs');
const c7 = require('../desktop/c7-schema.cjs');

const uid = p => p + '-' + crypto.randomUUID();

function makeTempDir(tag) {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `aicg-c7-${tag}-`));
}

async function buildSampleData(libraryId, repoRoot, { nodeCount = 5, mediaBytes = Buffer.from('synthetic-media-payload-01') } = {}) {
  const core = await import('../shared/core.mjs');
  const pid = uid('project');
  const g = core.emptyGraph(uid);
  g.projectId = pid;
  g.name = 'C7 Migration Test Project';

  const mediaSha = hash(mediaBytes);
  fs.mkdirSync(path.join(repoRoot, 'media'), { recursive: true });
  fs.writeFileSync(content(repoRoot, mediaSha), mediaBytes);

  for (let i = 0; i < nodeCount; i++) {
    const res = core.mutate(g, {
      type: 'node.create',
      kind: i % 2 === 0 ? 'prompt' : 'generate.video',
      label: `Node ${i + 1}`,
      position: { x: i * 320, y: 120 },
      text: `Prompt text for node ${i + 1}`
    }, { uid, hash });
    Object.assign(g, res.graph);
  }
  const aid = uid('asset'), mid = uid('media');
  g.mediaVersions[mid] = { assetId: aid, type: 'image', mime: 'image/png', ext: '.png', size: mediaBytes.length, sha256: mediaSha, width: 64, height: 64, codec: 'png', name: 'sample.png' };
  const imgNode = core.newNode('asset.image', 'Sample Image', { x: 0, y: 0 }, uid);
  imgNode.payload = { assetId: aid, mediaVersionId: mid };
  g.nodes.push(imgNode);
  g.revision++;
  core.assignCodes(g);
  core.validateGraph(g);

  const studioId = 'studio-' + pid;
  const legacyReceipt = {
    requestId: uid('req'),
    requestHash: hash('legacy-req'),
    kind: 'apply',
    studioId,
    projectId: pid,
    copyId: 'copy-' + hash(path.resolve(repoRoot).toLowerCase()).slice(0, 32),
    baseRevision: 0,
    committedRevision: 1,
    beforeScene: null,
    afterScene: { version: 2, ratio: '16:9' },
    undoTarget: null,
    at: new Date().toISOString()
  };

  return {
    schemaVersion: 6,
    libraryId,
    editRevision: 3,
    media: { [mediaSha]: { sha256: mediaSha, size: mediaBytes.length, mime: 'image/png' } },
    business: {
      workspace: {
        stages: {},
        projects: [{ id: pid, name: g.name, createdAt: 1, updatedAt: 1 }],
        tasks: [],
        images: {},
        videos: {},
        activeImage: null,
        activeVideo: null,
        assets: [],
        entities: [],
        canvasStudios: {
          [pid]: {
            [studioId]: {
              version: 1,
              revision: 1,
              scene: { version: 2, ratio: '16:9' },
              history: [legacyReceipt]
            }
          }
        },
        canvasStudioReceipts: [legacyReceipt]
      },
      maps: { receipts: [], latest: [], handoffDigests: [], storyboardAttempts: [], updateAttempts: [] },
      generated: { version: 1, drafts: [], requests: [], results: [] },
      stageWork: [],
      stageDrafts: [],
      ui: { activeProjectId: pid },
      canvasSection: {
        version: 1,
        graphs: { [pid]: g },
        originLinks: { [pid]: { [imgNode.id]: { kind: 'local-import', fullName: 'sample.png', aliasLabel: imgNode.label } } },
        catalog: { [aid]: { id: aid, kind: 'asset', name: 'sample.png', metadata: structuredClone(g.mediaVersions[mid]), mediaVersionId: mid, projectId: pid, nodeId: imgNode.id } },
        legacySnapshots: [],
        migrationReceipts: [],
        workspaceReceipts: []
      }
    }
  };
}

function createLegacyC6OnDisk(root, data, { saveId = uid('save'), poseName = null } = {}) {
  fs.mkdirSync(path.join(root, 'media'), { recursive: true });
  const identity = { format: 'AICG-UNIFIED-C6', version: 1, libraryId: data.libraryId };
  durable(path.join(root, 'library.json'), Buffer.from(JSON.stringify(identity)));
  const db = new DatabaseSync(path.join(root, 'work.sqlite'));
  try {
    db.exec(`
      CREATE TABLE meta(id TEXT PRIMARY KEY, revision INTEGER NOT NULL);
      CREATE TABLE commits(revision INTEGER PRIMARY KEY, payload TEXT NOT NULL, sha TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE save_bindings(id TEXT PRIMARY KEY, digest TEXT NOT NULL);
      CREATE TABLE save_operations(id TEXT PRIMARY KEY, digest TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL);
    `);
    const payload = JSON.stringify(data);
    const sha = hash(payload);
    const at = Date.now();
    const digest = hash(JSON.stringify({ expectedRevision: 0, payload, scope: Object.keys(data.business.canvasSection.graphs)[0] }));
    const receipt = {
      id: saveId,
      revision: 1,
      at,
      digest,
      scope: Object.keys(data.business.canvasSection.graphs)[0],
      capturedEditRevision: data.editRevision,
      graphRevisions: Object.fromEntries(Object.entries(data.business.canvasSection.graphs).map(([id, g]) => [id, g.revision]))
    };
    db.prepare('INSERT INTO meta VALUES(?,?)').run(data.libraryId, 1);
    db.prepare('INSERT INTO commits VALUES(?,?,?,?)').run(1, payload, sha, at);
    db.prepare('INSERT INTO save_bindings VALUES(?,?)').run(saveId, digest);
    db.prepare('INSERT INTO save_operations VALUES(?,?,?,?)').run(saveId, digest, 1, JSON.stringify(receipt));

    if (poseName) {
      db.exec(`
        CREATE TABLE studio_pose_meta(id INTEGER PRIMARY KEY,schema INTEGER NOT NULL,revision INTEGER NOT NULL);
        CREATE TABLE studio_pose_records(id TEXT PRIMARY KEY,payload TEXT NOT NULL,sha TEXT NOT NULL);
        CREATE TABLE studio_pose_bindings(id TEXT PRIMARY KEY,digest TEXT NOT NULL);
        CREATE TABLE studio_pose_receipts(id TEXT PRIMARY KEY,digest TEXT NOT NULL,receipt TEXT NOT NULL);
      `);
      const schema = require('../workbench-source/desktop/pose-schema.cjs');
      const poseRec = schema.makePoseRecord(
        poseName,
        {
          version: 1,
          joints: Object.fromEntries(['torso','neck','head','leftShoulder','leftElbow','leftWrist','rightShoulder','rightElbow','rightWrist','leftHip','leftKnee','leftAnkle','rightHip','rightKnee','rightAnkle'].map(k => [k, [0, 0, 0]]))
        },
        'pose-' + crypto.randomUUID()
      );
      const recJson = JSON.stringify(poseRec);
      db.prepare('INSERT INTO studio_pose_meta VALUES(1,1,1)').run();
      db.prepare('INSERT INTO studio_pose_records VALUES(?,?,?)').run(poseRec.id, recJson, hash(recJson));
    }
  } finally {
    db.close();
  }
  return { identity, saveId };
}

test('C7 repository saves, performs Dirty-Row incremental writes, detects tampering, and survives rollback/lost-ack', async () => {
  const dir = makeTempDir('dirty');
  const repo = new UnifiedRepository(dir);
  try {
    const opened = repo.open();
    assert.equal(opened.revision, 0);
    assert.equal(repo.identity.format, c7.C7_FORMAT);
    assert.equal(repo.identity.version, c7.C7_IDENTITY_VERSION);

    const data = await buildSampleData(repo.identity.libraryId, dir, { nodeCount: 40 });
    const pid = Object.keys(data.business.canvasSection.graphs)[0];

    // Also test putFile streaming media write
    const srcFile = path.join(dir, 'incoming.bin');
    const srcBytes = Buffer.from('streaming-file-content-for-putFile');
    fs.writeFileSync(srcFile, srcBytes);
    const srcSha = hash(srcBytes);
    await repo.putFile(srcFile, { sha256: srcSha, size: srcBytes.length, mime: 'video/mp4' });
    fs.unlinkSync(srcFile);
    assert.ok(fs.existsSync(content(dir, srcSha)));

    const save1 = await repo.save({ id: uid('save'), expectedRevision: 0, data, scope: pid });
    assert.equal(save1.revision, 1);
    assert.ok(repo.lastSaveStats.writtenRows > 40);

    // Modify 1 single node out of 41 -> Dirty-Row write should skip >= 40 nodes!
    const data2 = structuredClone(data);
    data2.editRevision++;
    data2.business.canvasSection.graphs[pid].nodes[0].label = 'Updated Only Node 1';
    data2.business.canvasSection.graphs[pid].revision++;

    // Test rollback preserves revision 1 and rowHashes
    repo.fault = 'rollback';
    await assert.rejects(() => repo.save({ id: uid('save-rb'), expectedRevision: 1, data: data2, scope: pid }), { code: 'QA_SAVE_ROLLBACK' });
    assert.equal(repo.revision(), 1);

    // Test lost-ack commits revision 2 and idempotent replay returns committed receipt
    const save2Id = uid('save-ack');
    repo.fault = 'lost-ack';
    await assert.rejects(() => repo.save({ id: save2Id, expectedRevision: 1, data: data2, scope: pid }), { code: 'ACK_UNKNOWN' });
    assert.equal(repo.revision(), 2);
    assert.ok(repo.lastSaveStats.skippedRows >= 40, `Expected >=40 skipped rows, got ${JSON.stringify(repo.lastSaveStats)}`);
    assert.ok(repo.lastSaveStats.writtenRows <= 10, `Expected <=10 written rows on 1-node edit, got ${JSON.stringify(repo.lastSaveStats)}`);
    const replayed = await repo.save({ id: save2Id, expectedRevision: 1, data: data2, scope: pid });
    assert.equal(replayed.status, 'committed');
    assert.equal(replayed.revision, 2);

    // Reopen and verify exact roundtrip + save #3 right after reopen still skips unchanged rows!
    repo.close();
    const repo2 = new UnifiedRepository(dir);
    try {
      const reloaded = repo2.open();
      assert.equal(reloaded.revision, 2);
      assert.equal(reloaded.data.business.canvasSection.graphs[pid].nodes[0].label, 'Updated Only Node 1');
      assert.equal(c7.computeStreamingLibraryDigest(reloaded.data), c7.computeStreamingLibraryDigest(data2));

      const data3 = structuredClone(reloaded.data);
      data3.editRevision++;
      data3.business.canvasSection.graphs[pid].nodes[1].label = 'Second Incremental Edit';
      data3.business.canvasSection.graphs[pid].revision++;
      await repo2.save({ id: uid('save3'), expectedRevision: 2, data: data3, scope: pid });
      assert.ok(repo2.lastSaveStats.skippedRows >= 40, `First save after reopen must still skip unchanged rows: ${JSON.stringify(repo2.lastSaveStats)}`);
    } finally {
      repo2.close();
    }

    // Tamper 1 node row in SQLite -> reopen must fail closed with LIBRARY_HASH
    const tamperDb = new DatabaseSync(path.join(dir, 'work.sqlite'));
    try {
      tamperDb.prepare("UPDATE graph_nodes SET payload_json = replace(payload_json, 'Updated Only Node 1', 'Tampered Node 1') WHERE ord = 0").run();
    } finally {
      tamperDb.close();
    }
    const repo3 = new UnifiedRepository(dir);
    assert.throws(() => repo3.open(), { code: 'LIBRARY_HASH' });
  } finally {
    try { repo.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Legacy C6 library automatically creates verified C6 backup before lossless C7 migration (including poses & save receipts)', async () => {
  const base = makeTempDir('migrate');
  const root = path.join(base, 'lib');
  const backupParent = path.join(base, 'backups');
  const libId = 'library-' + crypto.randomUUID();
  const data = await buildSampleData(libId, root, { nodeCount: 8 });
  const pid = Object.keys(data.business.canvasSection.graphs)[0];
  const { saveId } = createLegacyC6OnDisk(root, data, { poseName: 'Street Corner Lookback' });

  // 1. Fault before swap -> original C6 library.json & work.sqlite must stay 100% untouched
  const faultRepo = new UnifiedRepository(root, { migrationBackupDir: backupParent });
  faultRepo.fault = 'migration-before-swap';
  assert.throws(() => faultRepo.open(), { code: 'QA_MIGRATION_ROLLBACK' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'library.json'), 'utf8')).format, 'AICG-UNIFIED-C6');
  assert.equal(fs.readdirSync(root).filter(f => f.endsWith('.tmp')).length, 0);

  // 2. Real migration -> verified backup + lossless C7 upgrade
  const repo = new UnifiedRepository(root, { migrationBackupDir: backupParent });
  try {
    const loaded = repo.open();
    assert.equal(repo.identity.format, 'AICG-UNIFIED-C7');
    assert.equal(repo.identity.version, 2);
    assert.ok(repo.migrationReceipt?.backupPath);
    assert.ok(fs.existsSync(path.join(repo.migrationReceipt.backupPath, 'complete.json')));

    // Verify auto-generated pre-migration C6 backup passes full verifyBackup
    const verifiedBackup = await UnifiedRepository.verifyBackup(repo.migrationReceipt.backupPath);
    assert.equal(verifiedBackup.format, 'AICG-C6-BACKUP');
    assert.equal(verifiedBackup.libraryId, libId);
    assert.equal(verifiedBackup.revision, 1);
    assert.equal(verifiedBackup.poseRevision, 1);

    // Verify all data, studio deduplication, poses, and save receipt survived
    assert.equal(loaded.revision, 1);
    assert.equal(loaded.data.business.canvasSection.graphs[pid].nodes.length, 9);
    const studioEntry = Object.values(loaded.data.business.workspace.canvasStudios[pid])[0];
    assert.equal(studioEntry.history, undefined, 'Legacy duplicate history must be deduplicated');
    assert.ok(studioEntry.lastReceiptId);
    assert.equal(loaded.data.business.workspace.canvasStudioReceipts.length, 1);
    assert.equal(repo.receipt(saveId).status, 'committed');
    const poseCheck = require('../desktop/studio-pose-library.cjs').verify(repo.db, root);
    assert.equal(poseCheck.revision, 1);
    assert.equal(poseCheck.records[0].name, 'Street Corner Lookback');

    // 3. C7 backup (complete.jsonl) & restore v2 + legacy C6 backup restore
    const c7BackupDir = path.join(base, 'c7-backup');
    const c7RestoredDir = path.join(base, 'c7-restored');
    const bRes = await repo.backup(c7BackupDir);
    assert.equal(bRes.format, 'AICG-C7-BACKUP');
    assert.ok(fs.existsSync(path.join(c7BackupDir, 'complete.jsonl')));
    await UnifiedRepository.restore(c7BackupDir, c7RestoredDir);

    const reopenedC7 = new UnifiedRepository(c7RestoredDir);
    try {
      const r = reopenedC7.open();
      assert.equal(r.revision, 1);
      assert.equal(c7.computeStreamingLibraryDigest(r.data), c7.computeStreamingLibraryDigest(loaded.data));
    } finally {
      reopenedC7.close();
    }

    // Legacy C6 backup restore should also succeed and transparently open as C7
    const c6RestoredDir = path.join(base, 'c6-restored');
    await UnifiedRepository.restore(repo.migrationReceipt.backupPath, c6RestoredDir);
    const reopenedFromC6 = new UnifiedRepository(c6RestoredDir);
    try {
      const r = reopenedFromC6.open();
      assert.equal(reopenedFromC6.identity.format, 'AICG-UNIFIED-C7');
      assert.equal(r.revision, 1);
      assert.equal(r.data.business.canvasSection.graphs[pid].nodes.length, 9);
    } finally {
      reopenedFromC6.close();
    }
  } finally {
    repo.close();
    fs.rmSync(base, { recursive: true, force: true });
  }
});
