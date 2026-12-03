'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');

test('Wave 3 #24 & #28: Same-asset FIRST_FRAME+LAST_FRAME allowed in FIRST_LAST_FRAME, blocked in MULTI_REFERENCE; providerTaskValues isolates MiniMax H3 custom size', async () => {
  const ts = await import('../shared/task-settings.mjs');
  const sha = 'a'.repeat(64);
  const firstLastSame = {
    version: 1,
    mode: 'FIRST_LAST_FRAME',
    selections: [
      { assetNodeId: 'node-1', mediaVersionId: 'mv-1', contentSha256: sha, role: 'FIRST_FRAME', sequenceIndex: 0 },
      { assetNodeId: 'node-1', mediaVersionId: 'mv-1', contentSha256: sha, role: 'LAST_FRAME', sequenceIndex: 1 }
    ],
    parameters: {}
  };
  assert.doesNotThrow(() => ts.validateProviderSelection(firstLastSame));

  const firstLastDupSameRole = {
    ...firstLastSame,
    selections: [
      { assetNodeId: 'node-1', mediaVersionId: 'mv-1', contentSha256: sha, role: 'FIRST_FRAME', sequenceIndex: 0 },
      { assetNodeId: 'node-1', mediaVersionId: 'mv-1', contentSha256: sha, role: 'FIRST_FRAME', sequenceIndex: 1 }
    ]
  };
  assert.throws(() => ts.validateProviderSelection(firstLastDupSameRole), { code: 'TASK_SETTINGS_INVALID' });

  const multiRefDup = {
    version: 1,
    mode: 'MULTI_REFERENCE',
    selections: [
      { assetNodeId: 'node-1', mediaVersionId: 'mv-1', contentSha256: sha, role: 'REFERENCE', sequenceIndex: 0 },
      { assetNodeId: 'node-1', mediaVersionId: 'mv-1', contentSha256: sha, role: 'REFERENCE', sequenceIndex: 1 }
    ],
    parameters: {}
  };
  assert.throws(() => ts.validateProviderSelection(multiRefDup), { code: 'TASK_SETTINGS_INVALID' });

  // MiniMax H3 Image dimension isolation
  const mmCap = require('../desktop/minimax-provider.cjs').reference('MiniMax-H3-Image', 'TEXT_TO_IMAGE');
  const customParts = ts.providerTaskValues(mmCap, { area: '2K', aspect_ratio: '16:9' }, { size: '1280x720' }, 'custom');
  assert.equal(customParts.values.size, '1280x720');
  assert.equal(customParts.values.area, undefined);
  assert.equal(customParts.values.aspect_ratio, undefined);
  const presetParts = ts.providerTaskValues(mmCap, { size: '1280x720' }, { area: '2K', aspect_ratio: '16:9' }, 'preset');
  assert.equal(presetParts.values.size, 'auto');
  assert.equal(presetParts.values.area, '2K');
  assert.equal(presetParts.values.aspect_ratio, '16:9');
});

test('Wave 3 #25: result.view on already-viewed previewResultId is a no-op (unchanged: true) and does not dirty project', async () => {
  const { c2Mutation } = await import('../shared/runtime.mjs');
  const g = {
    projectId: 'p1',
    graphId: 'g1',
    revision: 5,
    nodes: [{ id: 'n1', kind: 'generate.image', payload: { previewResultId: 'r1', selectedResultId: 'r1' } }],
    edges: [],
    results: { r1: { id: 'r1', producerNodeId: 'n1', mediaStatus: 'ready', mediaVersionId: 'mv1', viewedAt: '2026-12-03T00:00:00Z' } },
    runs: {},
    textVersions: {},
    mediaVersions: {},
    reviews: {},
    reviewHistory: [],
    operations: {}
  };
  const out = c2Mutation(g, { type: 'result.view', nodeId: 'n1', resultId: 'r1' }, { uid: () => 'x', hash: () => 'h' });
  assert.equal(out.unchanged, true);
  assert.equal(out.graph.revision, 5);
});

test('Wave 3 #29: Runway non-JSON 4xx fails with RUNWAY_HTTP (not RUNWAY_RESPONSE_INVALID) and api-preflight preserves WAN_INPUT_ALPHA', async () => {
  const { RunwayProvider } = require('../desktop/runway-provider.cjs');
  const rp = new RunwayProvider({
    credential: async (_p, cb) => cb('synthetic-runway-key-1234567890'),
    request: async () => ({
      status: 403,
      headers: { 'x-request-id': 'req-rw-403', 'content-type': 'text/html' },
      body: Buffer.from('<html>403 Forbidden</html>')
    })
  });
  await assert.rejects(
    () => rp.query('11111111-1111-4111-8111-111111111111'),
    err => err.code === 'RUNWAY_HTTP' && err.httpStatus === 403 && err.requestId === 'req-rw-403'
  );

  // Wan alpha PNG error code survives api-preflight instead of collapsing to INPUT_DECODE
  const wan = require('../desktop/wan-provider.cjs');
  const { ConfigRepository } = require('../desktop/api-config.cjs');
  const zlib = require('node:zlib');
  const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc32 = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const pngChunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const tb = Buffer.from(t, 'ascii'); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([tb, d]))); return Buffer.concat([len, tb, d, crc]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(240, 0); ih.writeUInt32BE(240, 4); ih[8] = 8; ih[9] = 6; // RGBA alpha PNG
  const alphaPng = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pngChunk('IHDR', ih), pngChunk('IDAT', zlib.deflateSync(Buffer.alloc((240 * 4 + 1) * 240, 0))), pngChunk('IEND', Buffer.alloc(0))]);
  const sha = crypto.createHash('sha256').update(alphaPng).digest('hex');
  const cfg = new ConfigRepository().update({
    expectedRevision: 0,
    providers: [{ providerId: 'p1', displayName: 'Wan', kind: 'ORIGINAL', identitySource: 'USER', identityVerification: 'USER_DECLARED' }],
    connections: [{ connectionId: 'c1', providerId: 'p1', displayName: 'Wan', baseUrl: 'https://ws1.cn-beijing.maas.aliyuncs.com/api/v1', region: 'cn-beijing', protocolId: 'p1-01-A.V', protocolVersion: 'v1', authType: 'BEARER', credentialRequired: true, adaptationStatus: 'UNSUPPORTED' }],
    models: [{ modelId: 'm1', catalogProviderId: 'p1', displayName: 'Wan 3.0', mediaKind: 'VIDEO', originProviderId: 'UNKNOWN', canonicalModel: null, canonicalKnowledge: 'UNKNOWN', modelVersion: '1', lifecycle: 'ACTIVE' }],
    routings: [{ routingId: 'r1', connectionId: 'c1', modelId: 'm1', selector: { kind: 'MODEL_ID', wireModelId: 'wan3.0-video' }, operations: { submit: { method: 'POST', path: '/services/aigc/video-generation/video-synthesis' } }, adapterBinding: { adapterId: 'UNSUPPORTED', adapterVersion: '1' }, regionBinding: 'cn-beijing', accountScope: 'UNKNOWN', routeVersion: '1', verification: { implementation: 'UNSUPPORTED', accountEntitlement: 'UNKNOWN', realGeneration: 'NOT_RUN' } }]
  });
  const pre = await wan.prepare(
    cfg,
    { routingId: 'r1', configRevision: 0, mode: 'FIRST_FRAME', prompt: 'hello', selectedImages: [{ assetId: 'a1', role: 'FIRST_FRAME' }], overrides: {} },
    { owner: { libraryId: 'L', projectId: 'P', graphId: 'G', nodeId: 'N', graphRevision: 1 }, mediaKind: 'VIDEO', assets: [{ assetId: 'a1', assetNodeId: 'n1', url: 'canvas://media/m1', version: 'v1', sha256: sha }] },
    {},
    {
      readAsset: async () => ({ bytes: alphaPng, mime: 'image/png', filename: 'alpha.png' }),
      inspectAsset: async () => ({ mime: 'image/png', sha256: sha, size: alphaPng.length, width: 240, height: 240 })
    }
  );
  assert.equal(pre.ok, false);
  assert.equal(pre.code, 'WAN_INPUT_ALPHA');
});

test('Wave 3 #30: MCP session-recovery WRITE_TOOLS, stdio/connector timeouts, group-actions completed generate.*, and V2V local 4K cap', async () => {
  const recovery = require('../desktop/mcp/session-recovery.cjs');
  for (const tool of ['canvas_studio_execute', 'canvas_studio_undo', 'canvas_dropoff_stage', 'upload_begin', 'upload_chunk', 'upload_finish', 'upload_cancel']) {
    assert.ok(recovery.WRITE_TOOLS.has(tool), `Missing ${tool} in WRITE_TOOLS`);
  }

  const stdioSrc = fs.readFileSync(path.join(ROOT, 'desktop/mcp/stdio.cjs'), 'utf8');
  const connSrc = fs.readFileSync(path.join(ROOT, 'tools/connect-native-codex.cjs'), 'utf8');
  assert.match(stdioSrc, /canvas_dropoff_stage.*upload_finish.*150000/);
  assert.match(connSrc, /canvas_dropoff_stage.*upload_finish.*150000/);

  const ga = await import('../shared/group-actions.mjs');
  const g = {
    nodes: [
      { id: 'gen-done', kind: 'generate.image', payload: { selectedResultId: 'r1' } },
      { id: 'gen-empty', kind: 'generate.image', payload: {} }
    ],
    results: { r1: { id: 'r1', acceptance: { at: '2026-12-03T00:00:00Z' } } }
  };
  assert.equal(ga.isGroupMaterial(g.nodes[0], g), true);
  assert.equal(ga.isGroupMaterial(g.nodes[1], g), false);

  const v2v = await import('../shared/v2v-compatibility.mjs');
  const over4k = v2v.evaluateV2VCompatibility({
    width: 4000, height: 1800, fps: 24, durationMs: 5000,
    codec: 'h264', pixelFormat: 'yuv420p', size: 10_000_000, mime: 'video/mp4'
  });
  assert.equal(over4k.byteplusSeedance25.ready, false);
  assert.ok(over4k.byteplusSeedance25.issues.some(i => i.code === 'LOCAL_IMPORT_DIMENSION'));
});

test('Wave 3 #25, #26, #27, #28, #30: Source contracts verified cleanly', () => {
  const extractSrc = fs.readFileSync(path.join(ROOT, 'desktop/video-frame-extract.cjs'), 'utf8');
  assert.match(extractSrc, /sourceNode\.payload\?\.previewResultId \?\? sourceNode\.payload\?\.selectedResultId/);

  const appSrc = fs.readFileSync(path.join(ROOT, 'src-v2/App.tsx'), 'utf8');
  assert.match(appSrc, /n\.kind\.startsWith\('generate\.'\)\s*\?\s*s\.graph\.results\?\.\[n\.payload\.previewResultId \?\? n\.payload\.selectedResultId\]\?\.mediaVersionId/);
  assert.match(appSrc, /id === 'clone' && selection\.length/);
  assert.match(appSrc, /id === 'editPrompt' && selection\.length === 1/);
  assert.match(appSrc, /if \(!id \|\| id === 'search'\) return;/);

  const mainSrc = fs.readFileSync(path.join(ROOT, 'src-v2/main.tsx'), 'utf8');
  assert.match(mainSrc, /class AppErrorBoundary/);

  const cssSrc = fs.readFileSync(path.join(ROOT, 'src-v2/styles/theme-v2.css'), 'utf8');
  assert.doesNotMatch(cssSrc, /var\(--v2-text\)/);
  assert.match(cssSrc, /color:\s*var\(--v2-accent-ink\);/);

  const dockSrc = fs.readFileSync(path.join(ROOT, 'src-v2/components/LibTvDock.tsx'), 'utf8');
  assert.match(dockSrc, /hasAutoDuration/);
  assert.match(dockSrc, /setDimMode\('custom'\)/);
  assert.match(dockSrc, /allowSameAssetFirstLast/);

  const dropoffSrc = fs.readFileSync(path.join(ROOT, 'desktop/agent-dropoff.cjs'), 'utf8');
  assert.match(dropoffSrc, /old\.dropoffView \? \{ \.\.\.old\.dropoffView, status: old\.status \}/);
});
