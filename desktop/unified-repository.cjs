'use strict';
// UnifiedRepository v2 (C7 normalized sharded SQLite storage with lossless C6 auto-migration).
// Supports >=512 MiB per canvas metadata without monolithic JSON.stringify(), while preserving
// ACID save commits, exclusive writer lease, streaming media IO, and C6/C7 backup & restore.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync, backup } = require('node:sqlite');
const { error, hash } = require('./media.cjs');
const c7 = require('./c7-schema.cjs');
const { migrateC6ToC7Sync } = require('./c6-to-c7-migrator.cjs');

const ID = /^[-a-zA-Z0-9]{1,90}$/;
const BACKUP_ENTRY_RE = /^(library\.json|work\.sqlite|media\/[a-f0-9]{64}\.bin|runtime\/[-a-zA-Z0-9]+\/byteplus-result-sets\/set-[a-f0-9]{64}\/(?:[0-9]|1[0-6])\.(?:png|jpg|mp4|mov)|runtime\/[-a-zA-Z0-9]+\/(?:[-a-zA-Z0-9_.]+\/)*[^\\/:*?"<>|\u0000-\u001f]+\.(?:json|jsonl|mp4))$/;

function boundary(p) {
  let q = path.resolve(p);
  for (;;) {
    if (fs.existsSync(q) && fs.lstatSync(q).isSymbolicLink()) throw error('PATH_LINK', '資料路徑不能是連結');
    const parent = path.dirname(q);
    if (parent === q) break;
    q = parent;
  }
  return path.resolve(p);
}

function durable(file, bytes) {
  require('./secret-policy.cjs').assertSafe(bytes);
  boundary(file);
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  const fd = fs.openSync(tmp, 'wx');
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

function content(root, sha) {
  if (!/^[a-f0-9]{64}$/.test(sha)) throw error('MEDIA_HASH', '媒體摘要不合法');
  return boundary(path.join(root, 'media', sha + '.bin'));
}

// Bounded streaming 64KiB IO preserves complete original bytes; no lifetime media/backup quota.
const identityOf = s => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join('|');

function fileIO(file, expected = {}, dest = null) {
  const code = expected.code ?? 'BACKUP_HASH';
  const reject = () => { throw error(code, '檔案類型、大小、身份或摘要已變更'); };
  const target = boundary(file);
  const before = fs.lstatSync(target);
  if (!before.isFile() || before.isSymbolicLink() || !Number.isSafeInteger(before.size) || before.size < 0 || (expected.bytes !== undefined && before.size !== expected.bytes)) reject();
  const fd = fs.openSync(target, 'r');
  let out = null;
  try {
    if (identityOf(fs.fstatSync(fd)) !== identityOf(before)) reject();
    if (dest) out = fs.openSync(boundary(dest), 'wx');
    const hashState = crypto.createHash('sha256');
    const chunk = Buffer.allocUnsafe(64 * 1024);
    let size = 0;
    while (size < before.size) {
      const count = fs.readSync(fd, chunk, 0, Math.min(chunk.length, before.size - size), null);
      if (!count) reject();
      const bytes = chunk.subarray(0, count);
      hashState.update(bytes);
      if (out !== null) {
        let offset = 0;
        while (offset < count) {
          const n = fs.writeSync(out, bytes, offset, count - offset);
          if (!n) reject();
          offset += n;
        }
      }
      size += count;
    }
    if (fs.readSync(fd, chunk, 0, 1, null) !== 0 || identityOf(fs.fstatSync(fd)) !== identityOf(before) || identityOf(fs.lstatSync(boundary(target))) !== identityOf(before)) reject();
    const sha256 = hashState.digest('hex');
    if (expected.sha256 && sha256 !== expected.sha256) reject();
    if (out !== null) fs.fsyncSync(out);
    return { bytes: size, sha256 };
  } finally {
    if (out !== null) fs.closeSync(out);
    fs.closeSync(fd);
  }
}

function readC6BackupMetadata(file) {
  const target = boundary(file);
  const before = fs.lstatSync(target);
  if (!before.isFile() || before.size > 32 * 1024 * 1024) throw error('BACKUP_SIZE', '備份清單元資料超過32MiB或不是普通檔案');
  const fd = fs.openSync(target, 'r');
  try {
    if (identityOf(fs.fstatSync(fd)) !== identityOf(before)) throw error('BACKUP_HASH', '清單身份已變更');
    const bytes = Buffer.alloc(before.size);
    let at = 0;
    while (at < bytes.length) {
      const n = fs.readSync(fd, bytes, at, bytes.length - at, null);
      if (!n) throw error('BACKUP_HASH', '清單截斷');
      at += n;
    }
    const one = Buffer.alloc(1);
    if (fs.readSync(fd, one, 0, 1, null) !== 0 || identityOf(fs.fstatSync(fd)) !== identityOf(before) || identityOf(fs.lstatSync(boundary(target))) !== identityOf(before)) {
      throw error('BACKUP_HASH', '清單已變更');
    }
    const parsed = JSON.parse(bytes.toString('utf8'));
    return { parsed, manifestSha256: hash(bytes) };
  } finally {
    fs.closeSync(fd);
  }
}

function readC7BackupManifestStream(file) {
  const target = boundary(file);
  const before = fs.lstatSync(target);
  if (!before.isFile() || before.isSymbolicLink() || before.size < 2) throw error('BACKUP_FORMAT', '備份清單不是普通檔案');
  const fd = fs.openSync(target, 'r');
  const hashState = crypto.createHash('sha256');
  const files = [];
  let header = null;
  let leftover = '';
  const chunk = Buffer.allocUnsafe(64 * 1024);
  try {
    if (identityOf(fs.fstatSync(fd)) !== identityOf(before)) throw error('BACKUP_HASH', '清單身份已變更');
    let readTotal = 0;
    const processLine = line => {
      if (!line) return;
      if (line.length > 1024 * 1024) throw error('BACKUP_FORMAT', '備份清單單行超限');
      const obj = JSON.parse(line);
      if (obj && obj.manifest === true) {
        if (header) throw error('BACKUP_FORMAT', '備份清單重複標頭');
        header = obj;
      } else {
        files.push(obj);
      }
    };
    while (readTotal < before.size) {
      const count = fs.readSync(fd, chunk, 0, Math.min(chunk.length, before.size - readTotal), null);
      if (!count) throw error('BACKUP_HASH', '清單截斷');
      const slice = chunk.subarray(0, count);
      hashState.update(slice);
      readTotal += count;
      const text = leftover + slice.toString('utf8');
      const lines = text.split('\n');
      leftover = lines.pop();
      for (const line of lines) processLine(line.trim());
    }
    if (leftover.trim()) processLine(leftover.trim());
    const one = Buffer.alloc(1);
    if (fs.readSync(fd, one, 0, 1, null) !== 0 || identityOf(fs.fstatSync(fd)) !== identityOf(before) || identityOf(fs.lstatSync(boundary(target))) !== identityOf(before)) {
      throw error('BACKUP_HASH', '清單已變更');
    }
  } finally {
    fs.closeSync(fd);
  }
  if (!header || header.format !== 'AICG-C7-BACKUP' || header.version !== 2 || header.fileCount !== files.length) {
    throw error('BACKUP_FORMAT', 'C7 備份清單格式或計數不符');
  }
  return {
    parsed: {
      format: header.format,
      version: header.version,
      libraryId: header.libraryId,
      revision: header.revision,
      poseRevision: header.poseRevision,
      fileCount: header.fileCount,
      totalBytes: header.totalBytes,
      files
    },
    manifestSha256: hashState.digest('hex')
  };
}

function verifyBackupEntries(source, manifest, manifestSha256) {
  let total = 0;
  const seen = new Set();
  for (const e of manifest.files) {
    if (!e || typeof e.path !== 'string' || !BACKUP_ENTRY_RE.test(e.path) || e.path.includes('..') || seen.has(e.path)) {
      throw error('BACKUP_PATH', '備份路徑不合法');
    }
    seen.add(e.path);
    if (!Number.isSafeInteger(e.bytes) || e.bytes < 0 || !/^[a-f0-9]{64}$/.test(e.sha256 ?? '')) {
      throw error('BACKUP_HASH', '備份檔案大小或摘要不合法');
    }
    fileIO(path.join(source, e.path), e);
    total += e.bytes;
    if (!Number.isSafeInteger(total)) throw error('BACKUP_SIZE', '備份大小超過可表示範圍');
  }
  if (manifest.totalBytes !== undefined && manifest.totalBytes !== total) {
    throw error('BACKUP_HASH', '備份總位元組不符');
  }
  if (!seen.has('library.json') || !seen.has('work.sqlite')) {
    throw error('BACKUP_CLOSURE', '備份缺身份或主資料');
  }
  return { ...manifest, manifestSha256 };
}

function verifyBackupSync(source) {
  boundary(source);
  const c7Manifest = path.join(source, 'complete.jsonl');
  const c6Manifest = path.join(source, 'complete.json');
  if (fs.existsSync(c7Manifest)) {
    const { parsed, manifestSha256 } = readC7BackupManifestStream(c7Manifest);
    return verifyBackupEntries(source, parsed, manifestSha256);
  }
  const { parsed, manifestSha256 } = readC6BackupMetadata(c6Manifest);
  if (parsed.format !== 'AICG-C6-BACKUP' || parsed.version !== 1 || !Array.isArray(parsed.files)) {
    throw error('BACKUP_FORMAT', '備份格式不支援');
  }
  return verifyBackupEntries(source, parsed, manifestSha256);
}

class UnifiedRepository {
  constructor(root, options = {}) {
    this.root = boundary(root);
    this.file = path.join(this.root, 'work.sqlite');
    this.media = path.join(this.root, 'media');
    this.options = options;
    this.fault = null;
    this.rowHashes = new Map();
    this.lastSaveStats = null;
    this.migrationReceipt = null;
  }

  open() {
    const existing = fs.existsSync(this.file);
    if (fs.existsSync(path.join(this.root, 'INCOMPLETE.json'))) {
      throw error('LIBRARY_INCOMPLETE', '此副本標示不完整，原件保留');
    }
    fs.mkdirSync(this.root, { recursive: true });
    if (!existing) fs.mkdirSync(this.media, { recursive: true });
    const identityFile = path.join(this.root, 'library.json');
    if (fs.existsSync(this.file) !== fs.existsSync(identityFile)) {
      throw error('LIBRARY_INCOMPLETE', '整合庫缺少完整身份或資料，已保留原件');
    }

    let needsC6Migration = false;
    if (fs.existsSync(identityFile)) {
      const i = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
      if (i.format === c7.C7_FORMAT && i.version === c7.C7_IDENTITY_VERSION && ID.test(i.libraryId)) {
        this.identity = i;
      } else if (i.format === 'AICG-UNIFIED-C6' && i.version === 1 && ID.test(i.libraryId)) {
        this.identity = i;
        needsC6Migration = true;
      } else {
        throw error('LIBRARY_FORMAT', '此入口只讀取 C6/C7 整合副本');
      }
    } else {
      this.identity = {
        format: c7.C7_FORMAT,
        version: c7.C7_IDENTITY_VERSION,
        libraryId: 'library-' + crypto.randomUUID()
      };
      durable(identityFile, Buffer.from(JSON.stringify(this.identity)));
    }

    if (existing) {
      const st = fs.statSync(this.file);
      const fd = fs.openSync(this.file, 'r');
      const headerBytes = Buffer.alloc(16);
      try { fs.readSync(fd, headerBytes, 0, 16, 0); } finally { fs.closeSync(fd); }
      if (st.size < 100 || headerBytes.toString('binary') !== 'SQLite format 3\0') {
        throw error('LIBRARY_CORRUPT', '既有整合庫主資料損壞，原件保留；不建立空庫');
      }
    }

    this.lease = new DatabaseSync(path.join(this.root, '.writer.sqlite'));
    try {
      this.lease.exec('PRAGMA busy_timeout=0;CREATE TABLE IF NOT EXISTS writer(id INTEGER);BEGIN EXCLUSIVE');
      this.writerTransaction = true;

      if (existing && needsC6Migration) {
        const migrated = migrateC6ToC7Sync({
          root: this.root,
          dbFile: this.file,
          identityFile,
          mediaDir: this.media,
          identity: this.identity,
          backupParentDir: this.options.migrationBackupDir,
          fault: this.fault,
          boundary,
          durable,
          content,
          fileIO,
          verifyBackupSync
        });
        this.identity = migrated.identity;
        this.migrationReceipt = migrated;
      }

      if (existing) {
        const check = new DatabaseSync(this.file, { readOnly: true });
        try {
          if (check.prepare('PRAGMA quick_check').get().quick_check !== 'ok') {
            throw error('LIBRARY_CORRUPT', '既有整合庫資料檢查失敗');
          }
          c7.verifyC7Schema(check, this.identity.libraryId);
        } finally {
          check.close();
        }
      }

      this.db = new DatabaseSync(this.file);
      this.db.exec('PRAGMA synchronous=FULL;PRAGMA busy_timeout=0;');
      if (!existing) c7.initEmptyC7(this.db, this.identity.libraryId);
      if (this.db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') {
        throw error('LIBRARY_CORRUPT', '整合庫身份或資料檢查失敗');
      }
      c7.verifyC7Schema(this.db, this.identity.libraryId);
      require('./studio-pose-library.cjs').verify(this.db, this.root);
      return this.load();
    } catch (e) {
      this.close();
      if (/locked|busy/i.test(e.message)) throw error('LIBRARY_BUSY', '此整合副本已由另一實例開啟');
      throw e;
    }
  }

  revision() {
    return this.db.prepare('SELECT revision FROM library_meta').get().revision;
  }

  load() {
    const loaded = c7.loadC7(this.db, this.identity);
    this.rowHashes = loaded.rowHashes;
    if (!loaded.data) return { revision: loaded.revision, data: null };
    if (![6, 7].includes(loaded.data.schemaVersion) || loaded.data.libraryId !== this.identity.libraryId || loaded.data.business?.canvasSection?.version !== 1) {
      throw error('WORKSPACE_FORMAT', '保存格式或身份不支援');
    }
    this.verifyMedia(loaded.data);
    return { revision: loaded.revision, data: loaded.data, at: loaded.at };
  }

  verifyMedia(data) {
    const seen = new Set();
    for (const m of Object.values(data.media ?? {})) {
      if (!/^[a-f0-9]{64}$/.test(m.sha256) || !Number.isSafeInteger(m.size) || m.size <= 0 || typeof m.mime !== 'string') {
        throw error('MEDIA_SCHEMA', '媒體清單不合法');
      }
      if (seen.has(m.sha256)) continue;
      seen.add(m.sha256);
      fileIO(content(this.root, m.sha256), { bytes: m.size, sha256: m.sha256, code: 'MEDIA_MISSING' });
    }
  }

  async _commitMediaTemp(temp, dest, m) {
    try {
      await fsp.link(temp, dest);
    } catch (e) {
      if (e.code === 'EEXIST') {
        fileIO(dest, { bytes: m.size, sha256: m.sha256, code: 'MEDIA_CORRUPT' });
        return;
      }
      if (e.code === 'EPERM' || e.code === 'ENOTSUP' || e.code === 'EXDEV' || e.code === 'EACCES') {
        if (fs.existsSync(dest)) {
          fileIO(dest, { bytes: m.size, sha256: m.sha256, code: 'MEDIA_CORRUPT' });
          return;
        }
        try {
          await fsp.rename(temp, dest);
        } catch (re) {
          if (fs.existsSync(dest)) {
            fileIO(dest, { bytes: m.size, sha256: m.sha256, code: 'MEDIA_CORRUPT' });
            return;
          }
          throw re;
        }
        fileIO(dest, { bytes: m.size, sha256: m.sha256, code: 'MEDIA_CORRUPT' });
        return;
      }
      throw e;
    }
  }

  async put(bytes, m) {
    if (bytes.length !== m.size || hash(bytes) !== m.sha256) throw error('MEDIA_HASH', '媒體原字節核對失敗');
    const dest = content(this.root, m.sha256);
    if (fs.existsSync(dest)) {
      fileIO(dest, { bytes: m.size, sha256: m.sha256, code: 'MEDIA_CORRUPT' });
      return dest;
    }
    const temp = path.join(this.media, '.stage-' + crypto.randomUUID());
    const h = await fsp.open(temp, 'wx');
    try {
      await h.writeFile(bytes);
      await h.sync();
    } finally {
      await h.close();
    }
    try {
      await this._commitMediaTemp(temp, dest, m);
    } finally {
      await fsp.unlink(temp).catch(() => {});
    }
    return dest;
  }

  async putFile(sourcePath, m) {
    const dest = content(this.root, m.sha256);
    if (fs.existsSync(dest)) {
      fileIO(dest, { bytes: m.size, sha256: m.sha256, code: 'MEDIA_CORRUPT' });
      return dest;
    }
    const temp = path.join(this.media, '.stage-' + crypto.randomUUID());
    try {
      fileIO(sourcePath, { bytes: m.size, sha256: m.sha256, code: 'MEDIA_HASH' }, temp);
      await this._commitMediaTemp(temp, dest, m);
      return dest;
    } finally {
      await fsp.unlink(temp).catch(() => {});
    }
  }

  receipt(id) {
    if (!ID.test(id)) throw error('SAVE_ID', '保存ID不合法');
    const row = this.db.prepare('SELECT * FROM save_operations WHERE id=?').get(id);
    return row ? { ...JSON.parse(row.payload), status: 'committed' } : { status: 'not-found', operationId: id };
  }

  async save({ id, expectedRevision, data, scope }) {
    if (!ID.test(id) || !Number.isSafeInteger(expectedRevision)) throw error('SAVE_SCHEMA', '保存請求不合法');
    const secretPolicy = require('./secret-policy.cjs');
    const dataDigest = c7.computeStreamingLibraryDigest(data);
    const digest = hash(JSON.stringify({ expectedRevision, dataDigest, scope }));
    const bound = this.db.prepare('SELECT digest FROM save_bindings WHERE id=?').get(id);
    if (bound && bound.digest !== digest) throw error('IDEMPOTENCY_CONFLICT', '保存ID已綁定另一快照');
    const old = this.receipt(id);
    if (old.status === 'committed') return old;
    if (expectedRevision !== this.revision()) throw error('REVISION_CONFLICT', '磁碟保存版本已變更');
    this.verifyMedia(data);
    this.db.prepare('INSERT OR IGNORE INTO save_bindings VALUES(?,?)').run(id, digest);

    let tx = false;
    try {
      this.db.exec('BEGIN IMMEDIATE');
      tx = true;
      if (expectedRevision !== this.revision()) throw error('REVISION_CONFLICT', '保存期間磁碟版本已變更');
      const revision = expectedRevision + 1;
      const at = Date.now();
      const graphRevisions = Object.fromEntries(
        Object.entries(data.business.canvasSection.graphs).map(([pid, g]) => [pid, g.revision])
      );
      const { nextRowHashes, stats } = c7.saveC7Rows(this.db, data, revision, this.rowHashes, {
        assertSafeRow: row => secretPolicy.assertSafeRow(row)
      });
      const receipt = {
        id,
        revision,
        at,
        digest,
        scope,
        capturedEditRevision: data.editRevision,
        graphRevisions
      };
      const summary = {
        editRevision: data.editRevision,
        graphRevisions,
        stats
      };
      this.db.prepare('INSERT INTO save_commits VALUES(?,?,?,?)').run(revision, dataDigest, JSON.stringify(summary), at);
      this.db.prepare('INSERT INTO save_operations VALUES(?,?,?,?)').run(id, digest, revision, JSON.stringify(receipt));
      if (this.fault === 'rollback') throw error('QA_SAVE_ROLLBACK', '隔離測試保存回滾');
      this.db.exec('COMMIT');
      tx = false;
      this.rowHashes = nextRowHashes;
      this.lastSaveStats = stats;
      if (this.fault === 'lost-ack') throw error('ACK_UNKNOWN', '保存回執中斷，請查原操作');
      return { ...receipt, status: 'committed' };
    } finally {
      if (tx) this.db.exec('ROLLBACK');
      this.fault = null;
    }
  }

  async backup(dest) {
    boundary(dest);
    if (fs.existsSync(dest)) throw error('BACKUP_EXISTS', '備份目的地已存在');
    const saved = this.load();
    const poses = require('./studio-pose-library.cjs').verify(this.db, this.root);
    if (!saved.data) throw error('BACKUP_NO_COMMIT', '請先手動保存整合庫');
    fs.mkdirSync(dest);
    const entries = [];
    try {
      await backup(this.db, path.join(dest, 'work.sqlite'));
      if (this.revision() !== saved.revision || require('./studio-pose-library.cjs').verify(this.db, this.root).revision !== poses.revision) {
        throw error('BACKUP_REVISION_CHANGED', '備份期間已保存版本改變；原庫保留，請重新核對');
      }
      fileIO(path.join(this.root, 'library.json'), {}, path.join(dest, 'library.json'));
      const copy = (src, rel) => {
        boundary(src);
        if (rel === 'runtime/agent-dropoff' || rel.startsWith('runtime/agent-dropoff/')) return;
        const st = fs.lstatSync(src);
        if (!st.isDirectory() && rel.startsWith('media/') && !/^[a-f0-9]{64}\.bin$/.test(path.basename(src))) return;
        if (!st.isDirectory() && /\.(?:lock|claim|tmp|part)$|\.partial\.mp4$/.test(src)) return;
        if (st.isSymbolicLink()) throw error('PATH_LINK', '備份來源含連結');
        if (st.isDirectory()) {
          for (const n of fs.readdirSync(src)) copy(path.join(src, n), rel + '/' + n);
        } else {
          const target = path.join(dest, rel);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fileIO(src, {}, target);
        }
      };
      copy(this.media, 'media');
      const runtime = path.join(this.root, 'runtime');
      if (fs.existsSync(runtime)) copy(runtime, 'runtime');

      let totalBytes = 0;
      const scan = (dir, rel = '') => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const r = rel ? rel + '/' + e.name : e.name;
          if (e.isDirectory()) scan(path.join(dir, e.name), r);
          else {
            const info = fileIO(path.join(dir, e.name));
            entries.push({ path: r, ...info });
            totalBytes += info.bytes;
          }
        }
      };
      scan(dest);

      // Stream C7 JSONL manifest (no 32MiB complete.json size ceiling)
      const manifestTmp = boundary(path.join(dest, 'complete.jsonl.' + crypto.randomUUID() + '.tmp'));
      const manifestPath = boundary(path.join(dest, 'complete.jsonl'));
      const fd = fs.openSync(manifestTmp, 'wx');
      try {
        for (const entry of entries) fs.writeSync(fd, JSON.stringify(entry) + '\n');
        fs.writeSync(fd, JSON.stringify({
          manifest: true,
          format: 'AICG-C7-BACKUP',
          version: 2,
          libraryId: this.identity.libraryId,
          revision: saved.revision,
          poseRevision: poses.revision,
          fileCount: entries.length,
          totalBytes
        }) + '\n');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(manifestTmp, manifestPath);
      await UnifiedRepository.verifyBackup(dest);
      return { status: 'verified', format: 'AICG-C7-BACKUP', revision: saved.revision, poseRevision: poses.revision, fileCount: entries.length };
    } catch (e) {
      durable(path.join(dest, 'INCOMPLETE.json'), Buffer.from(JSON.stringify({ code: e.code ?? 'BACKUP_FAILED' })));
      throw e;
    }
  }

  static async verifyBackup(source) {
    return verifyBackupSync(source);
  }

  static async restore(source, dest) {
    const manifest = await this.verifyBackup(source);
    boundary(dest);
    if (fs.existsSync(dest)) throw error('RESTORE_EXISTS', '恢復目錄已存在');
    fs.mkdirSync(dest);
    try {
      for (const e of manifest.files) {
        const target = path.join(dest, e.path);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fileIO(path.join(source, e.path), e, target);
      }
      const rt = path.join(dest, 'runtime');
      if (fs.existsSync(rt)) {
        for (const entry of fs.readdirSync(rt, { withFileTypes: true })) {
          if (entry.isDirectory() && /^[-A-Za-z0-9]+$/.test(entry.name)) {
            require('./byteplus-journal.cjs').BytePlusJournal.rebindRestored(
              path.join(rt, entry.name),
              hash(path.resolve(dest))
            );
          }
        }
      }
      const repo = new UnifiedRepository(dest, {
        migrationBackupDir: path.join(path.dirname(dest), 'c6-restore-migration-backups')
      });
      try {
        const loaded = repo.open();
        const core = await import('../shared/core.mjs');
        for (const g of Object.values(loaded.data.business.canvasSection.graphs)) {
          core.validateGraph(g);
          for (const m of Object.values(g.mediaVersions)) {
            if (loaded.data.media[m.sha256]?.size !== m.size) throw error('BACKUP_CLOSURE', '恢復缺畫布媒體');
          }
        }
        if (require('./studio-pose-library.cjs').verify(repo.db, repo.root).revision !== (manifest.poseRevision ?? 0)) {
          throw error('RESTORE_IDENTITY', 'Pose backup revision mismatch');
        }
        if (loaded.revision !== manifest.revision || repo.identity.libraryId !== manifest.libraryId) {
          throw error('RESTORE_IDENTITY', '恢復身份／版本不符');
        }
      } finally {
        repo.close();
      }
      return { status: 'restored', revision: manifest.revision };
    } catch (e) {
      durable(path.join(dest, 'INCOMPLETE.json'), Buffer.from(JSON.stringify({ code: e.code ?? 'RESTORE_FAILED' })));
      throw e;
    }
  }

  close() {
    try {
      if (this.db) {
        if (this.db.isOpen !== false) this.db.close();
        this.db = null;
      }
      if (this.lease) {
        if (this.lease.isOpen !== false) {
          if (this.writerTransaction) {
            this.lease.exec('ROLLBACK');
            this.writerTransaction = false;
          }
          this.lease.close();
        }
        this.lease = null;
        this.writerTransaction = false;
      }
    } catch {
      throw error('LIBRARY_CLOSE_FAILED', 'SQLite 關閉未完成；保留資源與寫入保護，未批准退出。');
    }
  }
}

module.exports = {
  UnifiedRepository,
  boundary,
  durable,
  content,
  fileIO,
  verifyBackupSync,
  MAX_LIBRARY_PAYLOAD_BYTES: 1024 * 1024 * 1024 // C7 sharded SQLite removes 32MiB monolithic JSON cap
};
