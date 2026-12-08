'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { ResultFiles, mediaExtension, suggestedFileName } = require('../desktop/result-files.cjs');
const { UnifiedService, ProjectService } = require('../desktop/unified-service.cjs');
const { CanvasService: BaseCanvasService } = require('../desktop/service-v5.cjs');

class TestProjectService extends ProjectService {
  async init() {
    fs.mkdirSync(this.repo.root, { recursive: true });
    this.lockOwned = false;
    await BaseCanvasService.prototype.init.call(this);
    this.composition = await import('../shared/composition.mjs');
    this.installProjectCore();
    return this.read();
  }
}

function preload() {
  let api;
  const listeners = {};
  const calls = [];
  const electron = {
    contextBridge: { exposeInMainWorld: (_n, v) => (api = v) },
    ipcRenderer: {
      invoke: async (n, r) => {
        calls.push({ n, r });
        return { ok: true, value: { requested: true } };
      },
      on() {},
      send() {}
    },
    webUtils: {}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../desktop/c5-preload.cjs'), 'utf8'), {
    require: () => electron,
    process: { argv: [] },
    window: { addEventListener() {} },
    document: { addEventListener: (n, fn) => (listeners[n] ??= []).push(fn) },
    performance: { now: () => 1000 }
  });
  return { api, listeners, calls };
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
}

function makeMinimalPng() {
  const sig = Buffer.from('89504e470d0a1a0a', 'hex');
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = buf => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const tBuf = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([tBuf, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.from('00000001000000010802000000', 'hex');
  const idat = require('node:zlib').deflateSync(Buffer.from([0, 200, 140, 90]));
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

async function createUnifiedImageResult(t) {
  const root = makeTempDir('aicg-res-exp-');
  const libRoot = path.join(root, 'library');
  const exportRoot = path.join(root, 'exports');
  const saveDir = path.join(root, 'user-saves');
  const protectedDir = path.join(root, 'protected');
  fs.mkdirSync(saveDir, { recursive: true });
  fs.mkdirSync(protectedDir, { recursive: true });

  const host = new UnifiedService(libRoot, { ProjectService: TestProjectService });
  await host.init();
  t.after(async () => {
    await host.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const pid = 'project-' + crypto.randomUUID();
  await host.workspaceCommand({
    commandId: 'ws-' + crypto.randomUUID(),
    expectedRevision: host.data.editRevision,
    operation: { type: 'project-create', id: pid, name: 'Demo Product Shoot' }
  });
  await host.selectProject(pid);
  const s = host.active();
  const c = s.core;
  const uid = p => p + '-' + crypto.randomUUID();
  const hash = v => crypto.createHash('sha256').update(v).digest('hex');

  const pngBytes = makeMinimalPng();
  const meta = {
    type: 'image',
    mime: 'image/png',
    ext: '.png',
    size: pngBytes.length,
    sha256: hash(pngBytes),
    width: 1,
    height: 1
  };
  const binPath = s.repo.contentPath(meta);
  assert.equal(path.extname(binPath), '.bin', 'C7 unified repo should store internal media as .bin');
  fs.writeFileSync(binPath, pngBytes);

  let g = structuredClone(s.graph);
  const n = c.newNode('generate.image', 'S01-洞石极简主图-无道具', { x: 0, y: 0 }, uid);
  n.payload = { execution: 'mock', promptMode: 'inline', parameters: { sample: 'local-v1' } };
  const tid = uid('text');
  const text = 'Minimalist travertine gallery hero shot';
  n.payload.inlineTextVersionId = tid;
  g.textVersions[tid] = {
    sourceNodeId: n.id,
    sourceContentRevision: 1,
    encoding: 'utf-8',
    text,
    utf8Sha256: hash(text),
    byteLength: Buffer.byteLength(text)
  };
  g.nodes.push(n);
  c.assignCodes(g);

  const started = c.mutate(g, { type: 'run.start', nodeId: n.id, outcome: 'success' }, { uid, hash });
  g = started.graph;
  const run = g.runs[started.created[0]];
  run.state = 'succeeded';
  const rid = uid('result');
  const mid = uid('media');
  run.resultIds = [rid];
  g.results[rid] = {
    id: rid,
    runId: run.id,
    producerNodeId: n.id,
    mediaVersionId: mid,
    mode: 'mock',
    mediaStatus: 'ready',
    viewedAt: null,
    acceptance: null,
    createdAt: new Date().toISOString()
  };
  g.mediaVersions[mid] = { ...meta, resultId: rid, name: 'S01' };
  g.nodes.find(x => x.id === n.id).payload.previewResultId = rid;
  g.revision++;
  s.verifyGraph(g);
  s.graph = g;
  s.dirty = true;
  host.refresh();

  const req = () => ({
    projectId: s.graph.projectId,
    graphId: s.graph.graphId,
    nodeId: n.id,
    resultId: rid,
    mediaVersionId: mid,
    expectedRevision: s.graph.revision,
    confirmation: 'trusted-result-file-click/1'
  });

  return { root, exportRoot, saveDir, protectedDir, host, s, n, rid, mid, meta, pngBytes, binPath, req };
}

test('resultSaveAs preload enforces trusted save-as click and isolates from reveal clicks', async () => {
  const p = preload();
  const r = {
    projectId: 'project-1',
    graphId: 'graph-1',
    nodeId: 'node-1',
    resultId: 'result-1',
    mediaVersionId: 'media-1',
    expectedRevision: 7
  };
  const click = (action, trusted = true) =>
    p.listeners.click.forEach(fn =>
      fn({
        isTrusted: trusted,
        target: {
          closest: selector =>
            selector.includes('data-result-file-action')
              ? { disabled: false, dataset: { ...r, expectedRevision: '7', resultFileAction: action } }
              : null
        }
      })
    );

  assert.equal(typeof p.api.resultSaveAs, 'function');
  assert.equal((await p.api.resultSaveAs(r)).ok, false);
  click('save-as', false);
  assert.equal((await p.api.resultSaveAs(r)).ok, false);

  // Reveal click cannot trigger save-as
  click('reveal', true);
  assert.equal((await p.api.resultSaveAs(r)).ok, false);

  // Save-as click cannot trigger reveal
  click('save-as', true);
  assert.equal((await p.api.resultReveal(r)).ok, false);

  // Exact trusted save-as click works once
  click('save-as', true);
  const ok = await p.api.resultSaveAs(r);
  assert.equal(ok.ok, true);
  assert.equal(p.calls.at(-1).n, 'result:save-as');
  assert.equal(p.calls.at(-1).r.confirmation, 'trusted-result-file-click/1');
  assert.equal((await p.api.resultSaveAs(r)).ok, false);
});

test('ResultFiles.reveal materializes a readable .png instead of opening internal .bin blobs', async t => {
  const fx = await createUnifiedImageResult(t);
  const revealed = [];
  const files = new ResultFiles(() => fx.s, {
    exportRoot: fx.exportRoot,
    protectedRoots: [fx.protectedDir],
    showItem: p => revealed.push(p)
  });

  const res = await files.reveal(fx.req());
  assert.equal(res.requested, true);
  assert.equal(revealed.length, 1);
  const target = revealed[0];
  assert.notEqual(target, fx.binPath);
  assert.equal(path.extname(target), '.png');
  assert.ok(target.startsWith(fx.exportRoot + path.sep), 'revealed file should live under exportRoot');
  assert.ok(path.basename(target).includes('S01-洞石极简主图-无道具'));
  assert.deepEqual(fs.readFileSync(target), fx.pngBytes);

  // Second reveal reuses the exact readable file cleanly
  await files.reveal(fx.req());
  assert.equal(revealed.length, 2);
  assert.equal(revealed[1], target);
});

test('ResultFiles.saveAs writes verified image, validates extension/protected roots, and links subsequent reveal', async t => {
  const fx = await createUnifiedImageResult(t);
  const revealed = [];
  let nextSaveChoice = { canceled: true };
  const files = new ResultFiles(() => fx.s, {
    exportRoot: fx.exportRoot,
    protectedRoots: [fx.protectedDir],
    chooseSave: async () => nextSaveChoice,
    showItem: p => revealed.push(p)
  });

  // Cancel returns cleanly
  const cancelled = await files.saveAs(fx.req());
  assert.deepEqual(cancelled, { cancelled: true });

  // Mismatched extension rejected
  nextSaveChoice = { canceled: false, filePath: path.join(fx.saveDir, 'wrong.jpg') };
  await assert.rejects(files.saveAs(fx.req()), { code: 'SAVE_AS_NAME' });

  // Protected root rejected
  nextSaveChoice = { canceled: false, filePath: path.join(fx.protectedDir, 'blocked.png') };
  await assert.rejects(files.saveAs(fx.req()), { code: 'SAVE_AS_PROTECTED' });

  // Valid PNG save succeeds
  const savedTarget = path.join(fx.saveDir, 'S01-exported.png');
  nextSaveChoice = { canceled: false, filePath: savedTarget };
  const saved = await files.saveAs(fx.req());
  assert.equal(saved.saved, true);
  assert.equal(saved.path, savedTarget);
  assert.equal(saved.fileName, 'S01-exported.png');
  assert.deepEqual(fs.readFileSync(savedTarget), fx.pngBytes);

  // Subsequent reveal points directly to user's saved file instead of .bin or exports/
  await files.reveal(fx.req());
  assert.deepEqual(revealed, [savedTarget]);
});

test('suggestedFileName and mediaExtension sanitize node names cleanly', () => {
  assert.equal(mediaExtension({ type: 'image', ext: '.jpeg', mime: 'image/jpeg' }), '.jpg');
  assert.equal(mediaExtension({ type: 'video', ext: '', mime: 'video/mp4' }), '.mp4');
  assert.equal(
    suggestedFileName({ humanCode: 'I01', label: 'S01:主图/无道具?' }, { type: 'image', ext: '.png', sha256: 'a'.repeat(64) }),
    'I01-S01 主图 无道具.png'
  );
  assert.equal(
    suggestedFileName({ humanCode: 'S01', label: 'S01-洞石主图' }, { type: 'image', ext: '.png', sha256: 'b'.repeat(64) }),
    'S01-洞石主图.png'
  );
});

test('Media lightbox CSS prevents aspect-ratio distortion and App/Node UI expose save-as and non-closing output state', () => {
  const css = fs.readFileSync(path.join(__dirname, '../src-v2/styles/theme-v2.css'), 'utf8');
  assert.match(css, /\.v2-modal\.is-media-viewer\s*\{/);
  assert.match(css, /\.v2-media-viewer-stage\s+img,\s*\.v2-media-viewer-stage\s+video\s*\{[\s\S]*max-width:\s*100%;[\s\S]*width:\s*auto;[\s\S]*height:\s*auto;[\s\S]*object-fit:\s*contain;/);

  const app = fs.readFileSync(path.join(__dirname, '../src-v2/App.tsx'), 'utf8');
  assert.match(app, /className="v2-modal is-media-viewer"/);
  assert.match(app, /action="save-as"/);
  assert.match(app, /已设为当前输出/);
  assert.match(app, /设为当前输出/);

  const card = fs.readFileSync(path.join(__dirname, '../src-v2/components/CanvasNodeCard.tsx'), 'utf8');
  assert.match(card, /action="save-as"/);
  assert.match(card, /action="reveal"/);
});
