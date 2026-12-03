'use strict';
// Safe, automatic C6 -> C7 lossless migrator.
// Always creates and verifies an independent read-only C6 backup BEFORE mutating the live library.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { hash, error } = require('./media.cjs');
const c7 = require('./c7-schema.cjs');

const C6_SCHEMA = Object.freeze({
  meta: ['id', 'revision'],
  commits: ['revision', 'payload', 'sha', 'at'],
  save_bindings: ['id', 'digest'],
  save_operations: ['id', 'digest', 'revision', 'payload']
});

function verifyC6Database(db, expectedLibraryId) {
  if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') {
    throw error('LIBRARY_CORRUPT', '既有整合庫資料檢查失敗');
  }
  for (const [table, columns] of Object.entries(C6_SCHEMA)) {
    const actual = db.prepare('PRAGMA table_info(' + table + ')').all().map(r => r.name);
    if (JSON.stringify(actual) !== JSON.stringify(columns)) {
      throw error('LIBRARY_SCHEMA', '既有整合庫缺表或結構不支援；沒有修補原件');
    }
  }
  const rows = db.prepare('SELECT * FROM meta').all();
  if (rows.length !== 1 || rows[0].id !== expectedLibraryId || !Number.isSafeInteger(rows[0].revision) || rows[0].revision < 0) {
    throw error('LIBRARY_IDENTITY', '既有整合庫身份／版本不符');
  }
  const revision = rows[0].revision;
  let commitRow = null, data = null;
  if (revision > 0) {
    commitRow = db.prepare('SELECT * FROM commits WHERE revision=?').get(revision);
    if (!commitRow) throw error('LIBRARY_CORRUPT', '既有整合庫缺目前保存快照');
    if (hash(commitRow.payload) !== commitRow.sha) throw error('LIBRARY_HASH', '保存快照摘要不符');
    data = JSON.parse(commitRow.payload);
    if (data.schemaVersion !== 6 || data.libraryId !== expectedLibraryId || data.business?.canvasSection?.version !== 1) {
      throw error('WORKSPACE_FORMAT', '保存格式或身份不支援');
    }
  }
  return { revision, commitRow, data };
}

function deduplicateLegacyStudioHistory(data) {
  if (!data?.business?.workspace?.canvasStudios) return data;
  const out = structuredClone(data);
  const studios = out.business.workspace.canvasStudios;
  const receipts = out.business.workspace.canvasStudioReceipts ?? [];
  const existingIds = new Set(receipts.map(r => r.requestId));
  for (const [pid, map] of Object.entries(studios)) {
    for (const [sid, rec] of Object.entries(map ?? {})) {
      if (Array.isArray(rec?.history)) {
        for (const h of rec.history) {
          if (h?.requestId && !existingIds.has(h.requestId)) {
            receipts.push(structuredClone(h));
            existingIds.add(h.requestId);
          }
        }
        const last = rec.history.at(-1);
        if (last?.requestId && !rec.lastReceiptId) rec.lastReceiptId = last.requestId;
        delete rec.history;
      }
    }
  }
  if (receipts.length) out.business.workspace.canvasStudioReceipts = receipts;
  return out;
}

function copyPoseTables(srcDb, dstDb) {
  const hasPose = !!srcDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='studio_pose_meta'").get();
  if (!hasPose) return;
  dstDb.exec(`
    CREATE TABLE studio_pose_meta(id INTEGER PRIMARY KEY,schema INTEGER NOT NULL,revision INTEGER NOT NULL);
    CREATE TABLE studio_pose_records(id TEXT PRIMARY KEY,payload TEXT NOT NULL,sha TEXT NOT NULL);
    CREATE TABLE studio_pose_bindings(id TEXT PRIMARY KEY,digest TEXT NOT NULL);
    CREATE TABLE studio_pose_receipts(id TEXT PRIMARY KEY,digest TEXT NOT NULL,receipt TEXT NOT NULL);
  `);
  for (const r of srcDb.prepare('SELECT * FROM studio_pose_meta').all()) {
    dstDb.prepare('INSERT INTO studio_pose_meta VALUES(?,?,?)').run(r.id, r.schema, r.revision);
  }
  for (const r of srcDb.prepare('SELECT * FROM studio_pose_records').all()) {
    dstDb.prepare('INSERT INTO studio_pose_records VALUES(?,?,?)').run(r.id, r.payload, r.sha);
  }
  for (const r of srcDb.prepare('SELECT * FROM studio_pose_bindings').all()) {
    dstDb.prepare('INSERT INTO studio_pose_bindings VALUES(?,?)').run(r.id, r.digest);
  }
  for (const r of srcDb.prepare('SELECT * FROM studio_pose_receipts').all()) {
    dstDb.prepare('INSERT INTO studio_pose_receipts VALUES(?,?,?)').run(r.id, r.digest, r.receipt);
  }
}

function createPreMigrationBackupSync({ root, dbFile, identityFile, mediaDir, revision, poseRevision, backupParentDir, boundary, durable, fileIO, verifyBackupSync }) {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const backupBase = boundary(backupParentDir || path.join(path.dirname(root), 'c6-migration-backups'));
  fs.mkdirSync(backupBase, { recursive: true });
  const dest = boundary(path.join(backupBase, `c6-pre-migration-${stamp}-${crypto.randomUUID().slice(0, 8)}`));
  fs.mkdirSync(dest);
  const entries = [];
  try {
    fileIO(dbFile, {}, path.join(dest, 'work.sqlite'));
    fileIO(identityFile, {}, path.join(dest, 'library.json'));
    const copyTree = (src, rel) => {
      boundary(src);
      if (rel === 'runtime/agent-dropoff' || rel.startsWith('runtime/agent-dropoff/')) return;
      const st = fs.lstatSync(src);
      if (!st.isDirectory() && rel.startsWith('media/') && !/^[a-f0-9]{64}\.bin$/.test(path.basename(src))) return;
      if (!st.isDirectory() && /\.(?:lock|claim|tmp|part)$|\.partial\.mp4$/.test(src)) return;
      if (st.isSymbolicLink()) throw error('PATH_LINK', '備份來源含連結');
      if (st.isDirectory()) {
        for (const n of fs.readdirSync(src)) copyTree(path.join(src, n), rel + '/' + n);
      } else {
        const target = path.join(dest, rel);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fileIO(src, {}, target);
      }
    };
    if (fs.existsSync(mediaDir)) copyTree(mediaDir, 'media');
    const rt = path.join(root, 'runtime');
    if (fs.existsSync(rt)) copyTree(rt, 'runtime');
    const scan = (dir, rel = '') => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) scan(path.join(dir, e.name), r);
        else entries.push({ path: r, ...fileIO(path.join(dir, e.name)) });
      }
    };
    scan(dest);
    const identity = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
    durable(path.join(dest, 'complete.json'), Buffer.from(JSON.stringify({
      format: 'AICG-C6-BACKUP',
      version: 1,
      libraryId: identity.libraryId,
      revision,
      poseRevision,
      files: entries
    })));
    verifyBackupSync(dest);
    return dest;
  } catch (e) {
    try { durable(path.join(dest, 'INCOMPLETE.json'), Buffer.from(JSON.stringify({ code: e.code ?? 'MIGRATION_BACKUP_FAILED' }))); } catch {}
    throw e;
  }
}

function migrateC6ToC7Sync({ root, dbFile, identityFile, mediaDir, identity, backupParentDir, fault, boundary, durable, content, fileIO, verifyBackupSync }) {
  const c6Db = new DatabaseSync(dbFile, { readOnly: true });
  let c6State, poseBefore, bindings, ops;
  try {
    c6State = verifyC6Database(c6Db, identity.libraryId);
    poseBefore = require('./studio-pose-library.cjs').verify(c6Db, root);
    if (c6State.data) {
      const seen = new Set();
      for (const m of Object.values(c6State.data.media ?? {})) {
        if (!/^[a-f0-9]{64}$/.test(m.sha256) || !Number.isSafeInteger(m.size) || m.size <= 0 || typeof m.mime !== 'string') {
          throw error('MEDIA_SCHEMA', '媒體清單不合法');
        }
        if (seen.has(m.sha256)) continue;
        seen.add(m.sha256);
        fileIO(content(root, m.sha256), { bytes: m.size, sha256: m.sha256, code: 'MEDIA_MISSING' });
      }
    }
    bindings = c6Db.prepare('SELECT * FROM save_bindings').all();
    ops = c6Db.prepare('SELECT * FROM save_operations').all();
  } finally {
    c6Db.close();
  }

  // Mandatory verified read-only C6 safety backup BEFORE touching live files
  const backupPath = createPreMigrationBackupSync({
    root, dbFile, identityFile, mediaDir,
    revision: c6State.revision,
    poseRevision: poseBefore.revision,
    backupParentDir, boundary, durable, fileIO, verifyBackupSync
  });

  const tmpDbPath = boundary(path.join(root, `work.c7.${crypto.randomUUID()}.tmp`));
  const migratedData = c6State.data ? deduplicateLegacyStudioHistory(c6State.data) : null;
  const expectedDigest = migratedData ? c7.computeStreamingLibraryDigest(migratedData) : null;

  try {
    const tmpDb = new DatabaseSync(tmpDbPath);
    try {
      tmpDb.exec('PRAGMA synchronous=FULL;PRAGMA busy_timeout=0;');
      c7.createC7Tables(tmpDb);
      const srcRead = new DatabaseSync(dbFile, { readOnly: true });
      try {
        copyPoseTables(srcRead, tmpDb);
      } finally {
        srcRead.close();
      }
      tmpDb.exec('BEGIN IMMEDIATE');
      for (const b of bindings) tmpDb.prepare('INSERT INTO save_bindings VALUES(?,?)').run(b.id, b.digest);
      for (const o of ops) tmpDb.prepare('INSERT INTO save_operations VALUES(?,?,?,?)').run(o.id, o.digest, o.revision, o.payload);
      if (c6State.revision === 0) {
        const wsShell = JSON.stringify({});
        tmpDb.prepare('INSERT INTO library_meta VALUES(?,?,?,?,?,?,?)').run(identity.libraryId, 7, 0, 0, null, wsShell, hash(wsShell));
      } else {
        c7.saveC7Rows(tmpDb, migratedData, c6State.revision, new Map());
        const summary = {
          migratedFromC6: true,
          editRevision: migratedData.editRevision,
          graphRevisions: Object.fromEntries(Object.entries(migratedData.business.canvasSection.graphs).map(([id, g]) => [id, g.revision]))
        };
        tmpDb.prepare('INSERT INTO save_commits VALUES(?,?,?,?)').run(c6State.revision, expectedDigest, JSON.stringify(summary), c6State.commitRow.at);
      }
      tmpDb.exec('COMMIT');
    } finally {
      tmpDb.close();
    }

    // Reopen temp C7 DB read-only and verify 100% lossless roundtrip before atomic swap
    const checkDb = new DatabaseSync(tmpDbPath, { readOnly: true });
    try {
      if (checkDb.prepare('PRAGMA quick_check').get().quick_check !== 'ok') {
        throw error('MIGRATION_VERIFY_FAILED', 'C7 遷移後資料檢查失敗，保留原 C6 庫');
      }
      const verified = c7.loadC7(checkDb, identity);
      if (verified.revision !== c6State.revision) {
        throw error('MIGRATION_VERIFY_FAILED', 'C7 遷移後版本不一致，保留原 C6 庫');
      }
      if (migratedData && c7.computeStreamingLibraryDigest(verified.data) !== expectedDigest) {
        throw error('MIGRATION_VERIFY_FAILED', 'C7 遷移後內容摘要不一致，保留原 C6 庫');
      }
      const poseAfter = require('./studio-pose-library.cjs').verify(checkDb, root);
      if (poseAfter.revision !== poseBefore.revision || poseAfter.records.length !== poseBefore.records.length) {
        throw error('MIGRATION_VERIFY_FAILED', 'C7 遷移後姿勢庫不一致，保留原 C6 庫');
      }
    } finally {
      checkDb.close();
    }

    if (fault === 'migration-before-swap') {
      throw error('QA_MIGRATION_ROLLBACK', '隔離測試遷移中斷回滾；原 C6 庫保持不變');
    }

    // Atomic swap: replace work.sqlite and durably write new C7 library.json
    fs.renameSync(tmpDbPath, dbFile);
    const newIdentity = {
      format: c7.C7_FORMAT,
      version: c7.C7_IDENTITY_VERSION,
      libraryId: identity.libraryId,
      migratedFromC6: {
        revision: c6State.revision,
        backupPath,
        at: new Date().toISOString()
      }
    };
    durable(identityFile, Buffer.from(JSON.stringify(newIdentity)));
    return { identity: newIdentity, backupPath, fromRevision: c6State.revision };
  } catch (e) {
    try { if (fs.existsSync(tmpDbPath)) fs.unlinkSync(tmpDbPath); } catch {}
    throw e;
  }
}

module.exports = { verifyC6Database, deduplicateLegacyStudioHistory, migrateC6ToC7Sync };
