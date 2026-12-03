'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { hash, hashFile, FORMATS, error } = require('./media.cjs');
const { uid } = require('./service.cjs');
const secretPolicy = require('./secret-policy.cjs');
const { copyIdForHost } = require('./copy-identity.cjs');

const DROPOFF_TOOLS = ['canvas_dropoff_info', 'canvas_dropoff_stage'];
const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'video/mp4']);
const FILENAME_RE = /^[a-zA-Z0-9\u4e00-\u9fff._-]{1,120}$/;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function validateDropoffFilename(filename) {
  if (typeof filename !== 'string' || !FILENAME_RE.test(filename)) {
    throw error('MCP_DROPOFF_FILENAME', '交接檔名格式不合法；只允許單層安全檔名，禁止路徑與特殊符號');
  }
  if (filename === '.' || filename === '..' || filename.includes('..') || filename.startsWith('.') || filename.endsWith('.')) {
    throw error('MCP_DROPOFF_FILENAME', '交接檔名不可包含相對路徑或保留點號');
  }
  const stem = filename.split('.')[0] || '';
  if (WINDOWS_RESERVED_RE.test(stem)) {
    throw error('MCP_DROPOFF_FILENAME', '交接檔名不可使用系統保留名稱');
  }
  const ext = path.extname(filename).toLowerCase();
  const fmt = FORMATS[ext];
  if (!fmt || !ALLOWED_MIMES.has(fmt[1])) {
    throw error('MCP_UPLOAD_FORMAT', '交接盒僅接受 PNG/JPEG/WebP 圖片或 MP4 影片');
  }
  return { ext, fmt };
}

function assertNoSymlinkChain(baseRoot, targetDir) {
  const realBase = fs.realpathSync(baseRoot);
  const rel = path.relative(baseRoot, targetDir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw error('MCP_DROPOFF_UNSAFE', '交接目錄超出受控範圍');
  }
  let cursor = baseRoot;
  for (const seg of rel.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, seg);
    const st = fs.lstatSync(cursor);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw error('MCP_DROPOFF_UNSAFE', '交接目錄包含符號連結或非目錄節點');
    }
  }
  const realTarget = fs.realpathSync(targetDir);
  if (realTarget !== realBase && !realTarget.startsWith(realBase + path.sep)) {
    throw error('MCP_DROPOFF_UNSAFE', '交接目錄真實路徑超出受控範圍');
  }
  return realTarget;
}

class AgentDropoff {
  constructor(broker) {
    this.b = broker;
    this.activeDirs = new Set();
  }

  _baseRoot() {
    return this.b.s.host?.root ?? this.b.s.repo.root;
  }

  _scopeDir(scope) {
    const baseRoot = this._baseRoot();
    const libraryId = this.b.s.host?.repo?.identity?.libraryId ?? 'local';
    const copyId = this.b.s.host ? copyIdForHost(this.b.s.host) : 'local';
    const scopeHash = hash(`${libraryId}|${copyId}|${scope.handle}`).slice(0, 24);
    const dropoffRoot = path.join(baseRoot, 'runtime', 'agent-dropoff');
    const dir = path.join(dropoffRoot, scopeHash);
    fs.mkdirSync(dir, { recursive: true });
    assertNoSymlinkChain(baseRoot, dir);
    this.activeDirs.add(dir);
    return dir;
  }

  async info(session, args) {
    const scope = this.b.assert(session, args, false);
    const dropoffDir = this._scopeDir(scope);
    const { SEEDANCE_25_VIDEO_CONTRACT } = await import('../shared/v2v-compatibility.mjs');
    const result = {
      dropoffDir,
      scopeHandle: scope.handle,
      allowedFormats: {
        image: {
          mimes: ['image/png', 'image/jpeg', 'image/webp'],
          extensions: ['.png', '.jpg', '.jpeg', '.webp'],
          maxBytes: 64 * 1024 * 1024
        },
        video: {
          mimes: ['video/mp4'],
          extensions: ['.mp4'],
          maxBytes: 512 * 1024 * 1024,
          byteplusMaxBytes: SEEDANCE_25_VIDEO_CONTRACT.maxFileBytes
        }
      },
      seedance25Guidance: {
        minPixels: SEEDANCE_25_VIDEO_CONTRACT.minPixels,
        maxPixels: SEEDANCE_25_VIDEO_CONTRACT.maxPixels,
        minDimension: SEEDANCE_25_VIDEO_CONTRACT.minDimension,
        maxDimension: SEEDANCE_25_VIDEO_CONTRACT.maxDimension,
        minAspectRatio: SEEDANCE_25_VIDEO_CONTRACT.minAspectRatio,
        maxAspectRatio: SEEDANCE_25_VIDEO_CONTRACT.maxAspectRatio,
        recommended480p16x9: SEEDANCE_25_VIDEO_CONTRACT.recommended480p16x9,
        recommended720p16x9: SEEDANCE_25_VIDEO_CONTRACT.recommended720p16x9,
        fpsRange: [SEEDANCE_25_VIDEO_CONTRACT.minFps, SEEDANCE_25_VIDEO_CONTRACT.maxFps],
        durationRangeMs: [SEEDANCE_25_VIDEO_CONTRACT.minDurationMs, SEEDANCE_25_VIDEO_CONTRACT.maxDurationMs],
        editMinDurationMs: SEEDANCE_25_VIDEO_CONTRACT.editMinDurationMs,
        codec: SEEDANCE_25_VIDEO_CONTRACT.codec,
        pixelFormat: 'yuv420p'
      },
      cleanupPolicy: 'session-scoped; unconsumed files are removed when session closes or scope is revoked'
    };
    secretPolicy.assertSafe(result);
    this.b.event('tool-result', { tool: 'canvas_dropoff_info' });
    return result;
  }

  async stage(session, args) {
    const context = this.b.uploadContext(args);
    this.b.s.host?.assertContentWritable?.();

    const key = this.b.key('dropoff-' + args.requestId);
    const digest = hash(this.b.s.core.canonical(args));
    const old = [...this.b.uploads.values()].find(u => u.key === key);
    if (old) {
      if (old.digest !== digest) throw error('MCP_IDEMPOTENCY_CONFLICT', '同一 requestId 已綁定其他交接檔');
      if (old.stageWork) await old.stageWork;
      this.b.uploadCheck(context, old);
      return old.dropoffView ? { ...old.dropoffView, status: old.status } : old.dropoffView;
    }

    const liveUploads = [...this.b.uploads.values()].filter(
      u => u.epoch === context.epoch && ['creating', 'receiving', 'finishing', 'ready', 'cancelling'].includes(u.status)
    );
    if (liveUploads.length >= require('./mcp/contracts.cjs').MAX_IMPORT_ITEMS) {
      throw error('MCP_UPLOAD_LIMIT', '待匯入暫存素材已達單次上限');
    }

    const { fmt } = validateDropoffFilename(args.filename);
    if (fmt[1] !== args.mime || !Number.isSafeInteger(args.size) || args.size < 1 || args.size > fmt[2] * 1024 * 1024) {
      throw error('MCP_UPLOAD_FORMAT', '交接檔案類型或大小不符合限制');
    }

    const scope = this.b.assert(session, args, true);
    const dropoffDir = this._scopeDir(scope);
    const filePath = path.join(dropoffDir, args.filename);

    let st;
    try {
      st = await fsp.lstat(filePath);
    } catch (e) {
      if (e.code === 'ENOENT') throw error('MCP_DROPOFF_NOT_FOUND', '交接目錄中找不到指定檔案');
      throw error('MCP_DROPOFF_UNSAFE', '無法檢查交接檔案屬性');
    }
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1) {
      throw error('MCP_DROPOFF_UNSAFE', '交接檔案不可為目錄、符號連結或硬連結');
    }
    const realDir = fs.realpathSync(dropoffDir);
    const realFile = fs.realpathSync(filePath);
    if (realFile !== path.join(realDir, args.filename)) {
      throw error('MCP_DROPOFF_UNSAFE', '交接檔案真實路徑不符合受控目錄');
    }
    if (st.size !== args.size) {
      throw error('MCP_UPLOAD_SIZE', '交接檔案位元組大小與宣告不符');
    }

    const id = uid('upload');
    const u = {
      id,
      requestId: args.requestId,
      name: args.filename,
      size: args.size,
      sha256: args.sha256,
      mime: args.mime,
      file: filePath,
      fileIdentity: { dev: st.dev, ino: st.ino },
      key,
      digest,
      epoch: context.epoch,
      session: context.session,
      scopeHandle: context.scopeHandle,
      context,
      provision: 'session-scoped-dropoff',
      status: 'finishing',
      received: args.size,
      chunks: []
    };
    this.b.uploads.set(id, u);

    let staged = null;
    let ownership = null;
    u.stageWork = (async () => {
      try {
        const hashed = await hashFile(filePath);
        if (hashed.size !== args.size || hashed.sha256 !== args.sha256) {
          throw error('MCP_UPLOAD_HASH', '交接檔案 SHA-256 或位元組長度不符');
        }
        secretPolicy.assertSafeFile(filePath);
        staged = await this.b.s.prepare(filePath);
        const meta = staged.metadata;
        const stage = this.b.s.stages.get(staged.token);
        ownership = { ...this.b.uploadOwnership(u, staged.token), stage, stageFile: stage?.temp, stageIdentity: null };
        if (stage && stage.meta.sha256 === meta.sha256) {
          const stageStat = await fsp.lstat(stage.temp);
          if (stageStat.isFile() && !stageStat.isSymbolicLink() && stageStat.nlink === 1) {
            ownership.stageIdentity = { dev: stageStat.dev, ino: stageStat.ino };
          }
        }
        this.b.uploadCheck(context, u);
        if (u.status !== 'finishing') throw error('MCP_UPLOAD_CANCELLED', '交接暫存已取消');
        if (!stage || !ownership.stageIdentity || this.b.s.stages.get(staged.token) !== stage || meta.sha256 !== args.sha256 || meta.size !== args.size || meta.mime !== args.mime) {
          throw error('MCP_UPLOAD_HASH', '交接檔案解碼結果與宣告不符');
        }

        // Verify dropoff file identity was not swapped during prepare
        const stAfter = await fsp.lstat(filePath);
        if (!stAfter.isFile() || stAfter.isSymbolicLink() || stAfter.nlink !== 1 || stAfter.dev !== u.fileIdentity.dev || stAfter.ino !== u.fileIdentity.ino) {
          throw error('MCP_DROPOFF_UNSAFE', '交接檔案於校驗期間被替換');
        }

        let v2vCompatibility;
        if (meta.type === 'video') {
          const { evaluateV2VCompatibility } = await import('../shared/v2v-compatibility.mjs');
          v2vCompatibility = evaluateV2VCompatibility(meta);
        }

        u.stage = stage;
        u.stageIdentity = ownership.stageIdentity;
        u.stage.token = staged.token;
        u.stage.name = args.filename;
        u.stage.provision = 'session-scoped-dropoff';
        u.status = 'ready';

        const view = require('./mcp/broker.cjs').safe({
          uploadId: u.id,
          status: 'ready',
          name: u.name,
          metadata: structuredClone(meta),
          provision: 'session-scoped-dropoff',
          ...(v2vCompatibility ? { v2vCompatibility } : {})
        });
        u.dropoffView = view;
        this.b.event('tool-result', { tool: 'canvas_dropoff_stage' });
        return view;
      } catch (e) {
        if (!['cancelling', 'cancelled'].includes(u.status)) {
          u.status = /MCP_SCOPE/.test(e.code ?? '') ? 'cancelled' : 'failed';
        }
        if (staged?.token) {
          await this.b.s.cancel(staged.token).catch(() => {});
        }
        this.b.uploads.delete(id);
        if (/^(?:MCP_|SENSITIVE_|IMPORT_)/.test(e.code ?? '')) throw e;
        throw error('MCP_UPLOAD_DECODE', e.message || '交接檔案解碼驗證失敗');
      }
    })();
    u.tail = u.stageWork.then(() => undefined, () => undefined);
    return u.stageWork;
  }

  async query(session, name, args) {
    if (name === 'canvas_dropoff_info') return this.info(session, args);
    if (name === 'canvas_dropoff_stage') return this.stage(session, args);
    throw error('MCP_TOOL_NOT_AVAILABLE', name);
  }

  clear() {
    const dirs = [...this.activeDirs];
    this.activeDirs.clear();
    for (const dir of dirs) {
      try {
        if (!fs.existsSync(dir)) continue;
        const stDir = fs.lstatSync(dir);
        if (stDir.isSymbolicLink() || !stDir.isDirectory()) continue;
        for (const entry of fs.readdirSync(dir)) {
          const full = path.join(dir, entry);
          try {
            const st = fs.lstatSync(full);
            if (!st.isSymbolicLink() && st.isFile() && st.nlink === 1) {
              fs.unlinkSync(full);
            }
          } catch {}
        }
        try { fs.rmdirSync(dir); } catch {}
      } catch {}
    }
  }
}

module.exports = { AgentDropoff, DROPOFF_TOOLS, validateDropoffFilename };
