'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const { UnifiedService } = require('../desktop/unified-service.cjs');
const { StudioService, studioOwner } = require('../desktop/studio-service.cjs');
const { CanvasContext } = require('../desktop/canvas-context.cjs');
const { R3Broker } = require('../desktop/r3-broker.cjs');
const { StudioRenderBridge } = require('../desktop/studio-render-bridge.cjs');
const { tools } = require('../desktop/mcp/contracts.cjs');
const { hash } = require('../desktop/media.cjs');

const uid = p => `${p}-${crypto.randomUUID()}`;

function createTempRoot() {
  const parent = process.env.AICG_TEST_ROOT || os.tmpdir();
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(parent), 'aicg-studio-lp-mcp-'));
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function makeTinyPng(seed = 40, w = 16, h = 16) {
  const crc32 = buf => {
    let c = 0xffffffff;
    for (const b of buf) {
      c ^= b;
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length, 0);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([size, t, data, check]);
  };
  const raw = Buffer.alloc((1 + w * 4) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (1 + w * 4) + 1 + x * 4;
      raw[o] = (seed + x * 10) & 255;
      raw[o + 1] = (50 + y * 10) & 255;
      raw[o + 2] = 180;
      raw[o + 3] = 255;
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
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function importSyntheticPngOffline(host, label = 'Prop Ref PNG', seed = 42) {
  const s = host.active();
  const pngBytes = makeTinyPng(seed, 16, 16);
  const pngSha = hash(pngBytes);
  const meta = {
    type: 'image',
    mime: 'image/png',
    ext: '.png',
    size: pngBytes.length,
    sha256: pngSha,
    width: 16,
    height: 16,
    codec: 'png',
    name: `${label}.png`,
  };
  await host.repo.put(pngBytes, meta);
  s.commandContext = { actor: 'offline-studio-mcp-test' };
  let imported;
  try {
    imported = s.command({
      commandVersion: 1,
      commandId: uid('cmd'),
      projectId: s.graph.projectId,
      graphId: s.graph.graphId,
      expectedRevision: s.graph.revision,
      operation: {
        type: 'asset.import',
        metadata: meta,
        classification: 'generic',
        label,
        source: { kind: 'local-user-image', name: `${label}.png`, sha256: pngSha, sourceId: uid('src') },
        position: { x: 0, y: 0 },
      },
    });
  } finally {
    s.commandContext = null;
  }
  const assetNodeId = imported.createdIds[0];
  const node = s.graph.nodes.find(n => n.id === assetNodeId);
  const mediaVersionId = node.payload.mediaVersionId;
  const m = s.graph.mediaVersions[mediaVersionId];
  return {
    assetNodeId,
    mediaVersionId,
    m,
    pngBytes,
    materialRef: { assetNodeId, mediaVersionId, sha256: m.sha256 },
  };
}

async function loadDomain() {
  const [spatial, state, pose] = await Promise.all([
    import('../studio-domain/spatial-state.mjs'),
    import('../studio-domain/state.mjs'),
    import('../studio-domain/pose-state.mjs'),
  ]);
  return { ...spatial, ...state, ...pose };
}

async function setupMcpFixture(rootDir) {
  const host = new UnifiedService(rootDir);
  try {
    await host.init();
    const pid = uid('project');
    await host.workspaceCommand({
      commandId: uid('cmd'),
      expectedRevision: host.data.editRevision,
      operation: { type: 'project-create', id: pid, name: 'Studio Lighting Props MCP Test', description: 'offline mcp fixture' },
    });
    await host.selectProject(pid);
    const studio = new StudioService(host);
    await studio.ready;
    const scope = { owner: studioOwner(host), studioId: `studio-${pid}` };
    const ctx = new CanvasContext(host, { draftStatus: () => false });
    const b = new R3Broker(host.active(), ctx, { engineering: true });
    const session = uid('session');
    b.connect(session, Date.now() + 3600000);
    b.grant({ proposalPermission: true }, 'engineering-test');
    const args = (extra = {}) => ({
      scope: b.scope.handle,
      projectId: scope.owner.projectId,
      graphId: scope.owner.graphId,
      ...extra,
    });
    const call = (name, extra = {}) => b.query(session, name, args(extra));
    const snapshot = async (limit = 10) => {
      const context = await call('canvas_context_read', { target: { canvas: true }, limit });
      const row = await call('canvas_studio_read', { snapshotId: context.snapshotId, studioId: scope.studioId, limit });
      return {
        wire: { ...args(), snapshotId: context.snapshotId, studioSnapshotId: row.studioSnapshotId, studioId: scope.studioId },
        context,
        row,
      };
    };
    return { host, studio, scope, pid, ctx, b, session, args, call, snapshot };
  } catch (e) {
    await host.close().catch(() => {});
    throw e;
  }
}

test('Test 1 (MCP): End-to-end e-commerce atomic staging from empty studio with pinned materialRef, lighting, backdrop, and framing', async () => {
  const { dir, cleanup } = createTempRoot();
  let f;
  try {
    const d = await loadDomain();
    f = await setupMcpFixture(path.join(dir, 't1'));
    const { materialRef } = await importSyntheticPngOffline(f.host, 'Perfume Bottle Label', 42);

    const initialSnap = await f.snapshot();
    assert.equal(initialSnap.row.sceneRevision, 0);
    assert.deepEqual(initialSnap.row.propCreationContract.initialize, { type: 'cast.initialize' });
    assert.deepEqual(initialSnap.row.creationContract.initialize, { type: 'cast.initialize' });
    assert.equal(initialSnap.row.lighting, null);
    assert.equal(initialSnap.row.backdrop, null);
    assert.deepEqual(initialSnap.row.props, { items: [], total: 0, complete: true });
    assert.deepEqual(initialSnap.row.propMaterialStatus, []);

    const modelPerson = d.newPerson(f.scope.studioId, 'Model Holding', 'person-model', [-0.25, 0, 0]);
    modelPerson.pose.joints.rightShoulder = [-35, -15, -25];
    modelPerson.pose.joints.rightElbow = [-75, 0, 0];
    modelPerson.pose.joints.rightWrist = [10, 0, 10];

    const perfumeProp = {
      id: 'prop-perfume',
      sceneId: f.scope.studioId,
      name: 'Perfume Bottle',
      shape: 'cylinder',
      position: [0.18, 1.05, 0.22],
      rotation: [0, 25, 0],
      scale: [0.08, 0.18, 0.08],
      color: '#d4af37',
      materialRef,
    };

    const lightPatch = { position: [2.2, 4.8, 3.2], rotation: [5, -15, 0], aim: 'target', power: 760, ambient: 0.65 };
    const backdropPatch = { color: '#f4efe6', show: true, ground: false };
    const cameraPatch = { position: [0.5, 1.4, 3.8], rotation: [0, 0, 0], aim: 'target', focalLengthMm: 85, target: [0.1, 1.0, 0.15], ratio: '3:4' };

    const execRes = await f.call('canvas_studio_execute', {
      ...initialSnap.wire,
      requestId: uid('stage-ecom'),
      summary: 'Atomic e-commerce staging',
      operations: [
        { type: 'cast.initialize' },
        { type: 'person.create', person: modelPerson },
        { type: 'prop.create', prop: perfumeProp },
        { type: 'lighting.set', patch: lightPatch },
        { type: 'backdrop.set', patch: backdropPatch },
        { type: 'camera.set', patch: cameraPatch },
      ],
    });
    assert.equal(execRes.status, 'applied');
    assert.equal(execRes.saved, false);
    assert.equal(f.host.repo.revision(), 0);

    const afterSnap = await f.snapshot();
    assert.deepEqual(afterSnap.row.lighting, lightPatch);
    assert.deepEqual(afterSnap.row.backdrop, { mode: 'color', show: true, color: '#f4efe6', ground: false, lighting: false });
    assert.deepEqual(afterSnap.row.props, { items: [perfumeProp], total: 1, complete: true });
    assert.deepEqual(afterSnap.row.propMaterialStatus, [{ propId: 'prop-perfume', available: true, kind: 'fixed-image-reference' }]);
    assert.equal(afterSnap.row.camera.ratio, '3:4');
    assert.deepEqual(afterSnap.row.camera.target, [0.1, 1.0, 0.15]);
    assert.equal(afterSnap.row.camera.focalLengthMm, 85);
    assert.equal(afterSnap.row.propCreationContract, null);
    assert.equal(afterSnap.row.creationContract, null);
  } finally {
    await f?.host.close().catch(() => {});
    cleanup();
  }
});

test('Test 2 (MCP): Already-v3 initialize contract handles 1-person/0-prop and 0-person/1-prop accurately', async () => {
  const { dir, cleanup } = createTempRoot();
  let f1;
  let f2;
  try {
    const d = await loadDomain();
    const canonicalOneOf = tools.find(t => t.name === 'canvas_studio_execute').inputSchema.properties.operations.items.oneOf;
    const expectedPersonSchema = canonicalOneOf.find(s => s.properties.type.const === 'person.create');
    const expectedPropSchema = canonicalOneOf.find(s => s.properties.type.const === 'prop.create');

    // Case A: v3 with 1 person, 0 props
    f1 = await setupMcpFixture(path.join(dir, 'v3-person-only'));
    const v3PersonOnly = {
      ...d.defaultStage(),
      version: 3,
      subject: { kind: 'builtin', id: 'person' },
      people: { version: 1, sceneId: f1.scope.studioId, persons: [d.newPerson(f1.scope.studioId, 'Actor 1', 'person-1')] },
    };
    await f1.studio.apply({ ...f1.scope, requestId: uid('apply-p'), expectedSceneRevision: 0, scene: v3PersonOnly });

    const snap1 = await f1.snapshot();
    assert.equal(snap1.row.creationContract, null);
    assert.ok(snap1.row.propCreationContract);
    assert.equal(snap1.row.propCreationContract.initialize, null);
    assert.deepEqual(snap1.row.propCreationContract.propCreateSchema, expectedPropSchema);

    // Adding a prop directly without cast.initialize succeeds
    const addProp = await f1.call('canvas_studio_execute', {
      ...snap1.wire,
      requestId: uid('add-prop'),
      summary: 'Add prop on v3 person-only scene',
      operations: [{ type: 'prop.create', prop: d.newProp(f1.scope.studioId, 'Stand', 'prop-1') }],
    });
    assert.equal(addProp.status, 'applied');

    // Case B: v3 with 0 people, 1 prop
    f2 = await setupMcpFixture(path.join(dir, 'v3-prop-only'));
    const v3PropOnly = {
      ...d.defaultStage(),
      version: 3,
      subject: { kind: 'builtin', id: 'person' },
      people: { version: 1, sceneId: f2.scope.studioId, persons: [] },
      props: [d.newProp(f2.scope.studioId, 'Solo Prop', 'prop-solo')],
    };
    await f2.studio.apply({ ...f2.scope, requestId: uid('apply-prop'), expectedSceneRevision: 0, scene: v3PropOnly });

    const snap2 = await f2.snapshot();
    assert.ok(snap2.row.creationContract);
    assert.equal(snap2.row.creationContract.initialize, null);
    assert.deepEqual(snap2.row.creationContract.personCreateSchema, expectedPersonSchema);
    assert.equal(snap2.row.propCreationContract, null);

    // Adding a person directly without cast.initialize succeeds
    const addPerson = await f2.call('canvas_studio_execute', {
      ...snap2.wire,
      requestId: uid('add-person'),
      summary: 'Add person on v3 prop-only scene',
      operations: [{ type: 'person.create', person: d.newPerson(f2.scope.studioId, 'Actor Late', 'person-late') }],
    });
    assert.equal(addPerson.status, 'applied');
  } finally {
    await f1?.host.close().catch(() => {});
    await f2?.host.close().catch(() => {});
    cleanup();
  }
});

test('Test 3 (MCP): Max capacity (4 people + 8 props) canvas_studio_read wire envelope stays strictly < 59,000 bytes', async () => {
  const { dir, cleanup } = createTempRoot();
  let f;
  try {
    const d = await loadDomain();
    f = await setupMcpFixture(path.join(dir, 't3'));
    const { materialRef } = await importSyntheticPngOffline(f.host, 'Max Cap Ref', 77);

    const maxScene = {
      ...d.defaultStage(),
      version: 3,
      subject: { kind: 'builtin', id: 'person' },
      people: {
        version: 1,
        sceneId: f.scope.studioId,
        persons: Array.from({ length: 4 }, (_, i) => ({
          ...d.newPerson(f.scope.studioId, `Model-${i}-Full`, `person-max-${i}`, [i - 1.5, 0, i * 0.25]),
          materialRef,
        })),
      },
      props: Array.from({ length: 8 }, (_, i) => ({
        ...d.newProp(f.scope.studioId, `Product-Prop-${i}`, `prop-max-${i}`, ['box', 'cylinder', 'sphere'][i % 3], [i * 0.3, 0.5, -0.2]),
        scale: [0.25 + i * 0.1, 0.5, 0.3],
        materialRef,
      })),
    };
    await f.studio.apply({ ...f.scope, requestId: uid('apply-max'), expectedSceneRevision: 0, scene: maxScene });

    const snap = await f.snapshot(10);
    assert.equal(snap.row.people.items.length, 4);
    assert.equal(snap.row.people.complete, true);
    assert.equal(snap.row.props.items.length, 8);
    assert.equal(snap.row.props.total, 8);
    assert.equal(snap.row.props.complete, true);
    assert.equal(snap.row.propMaterialStatus.length, 8);

    const wireEnvelope = {
      jsonrpc: '2.0',
      id: 'bounded-response',
      result: {
        content: [{ type: 'text', text: JSON.stringify(snap.row) }],
        structuredContent: snap.row,
        isError: false,
      },
    };
    const wireBytes = Buffer.byteLength(JSON.stringify(wireEnvelope));
    assert.ok(wireBytes < 59000, `Expected wire envelope < 59000 bytes, got ${wireBytes}`);
  } finally {
    await f?.host.close().catch(() => {});
    cleanup();
  }
});

test('Test 4 (MCP): Unread guards, assertRead, MCP_SCHEMA boundaries/unknown keys, and HDR STUDIO_SOURCE_UNAVAILABLE', async () => {
  const { dir, cleanup } = createTempRoot();
  let f;
  try {
    const d = await loadDomain();
    f = await setupMcpFixture(path.join(dir, 't4'));
    const img1 = await importSyntheticPngOffline(f.host, 'Read Image One', 10);
    const img2 = await importSyntheticPngOffline(f.host, 'Unread Image Two', 20);

    const existingProp = d.newProp(f.scope.studioId, 'Existing Prop', 'prop-existing', 'box', [0, 0.5, 0]);
    const scene = {
      ...d.defaultStage(),
      version: 3,
      subject: { kind: 'builtin', id: 'person' },
      people: { version: 1, sceneId: f.scope.studioId, persons: [d.newPerson(f.scope.studioId, 'Model', 'person-1')] },
      props: [existingProp],
    };
    await f.studio.apply({ ...f.scope, requestId: uid('apply-init'), expectedSceneRevision: 0, scene });

    // 1. Unread / unknown propId in prop.update and prop.remove rejects with MCP_STUDIO_PROP_NOT_READ
    let snap = await f.snapshot(10);
    for (const op of [
      { type: 'prop.update', propId: 'prop-unknown', patch: { name: 'Bad' } },
      { type: 'prop.remove', propId: 'prop-unknown' },
    ]) {
      await assert.rejects(
        () => f.call('canvas_studio_execute', {
          ...snap.wire,
          requestId: uid('unread-prop'),
          summary: 'unread unknown prop',
          operations: [op],
        }),
        { code: 'MCP_STUDIO_PROP_NOT_READ' }
      );
    }

    // Also test existing prop missing from readPropIds
    f.b.studioTools.rows.get(snap.wire.studioSnapshotId).readPropIds.delete(existingProp.id);
    await assert.rejects(
      () => f.call('canvas_studio_execute', {
        ...snap.wire,
        requestId: uid('unread-existing-prop'),
        summary: 'existing prop deleted from readPropIds',
        operations: [{ type: 'prop.update', propId: existingProp.id, patch: { name: 'Blocked' } }],
      }),
      { code: 'MCP_STUDIO_PROP_NOT_READ' }
    );

    // 2. canvas_studio_render rejects with MCP_STUDIO_PROP_NOT_READ if readPropIds is missing a prop
    let renderSent = 0;
    f.host.studioRender = new StudioRenderBridge({
      send: () => { renderSent++; },
      publish: async () => { throw Error('should not publish'); },
    });
    await assert.rejects(
      () => f.call('canvas_studio_render', {
        ...snap.wire,
        requestId: uid('render-unread-prop'),
        name: 'Blocked Render',
      }),
      { code: 'MCP_STUDIO_PROP_NOT_READ' }
    );
    assert.equal(renderSent, 0);

    // 2b. Historical >8 props scene blocks canvas_studio_render with STUDIO_PROP_LIMIT after reading all props
    const ninePropsScene = {
      ...scene,
      props: Array.from({ length: 9 }, (_, i) => d.newProp(f.scope.studioId, `Hist Prop ${i}`, `prop-hist-${i}`)),
    };
    f.host.data.business.workspace.canvasStudios[f.pid][f.scope.studioId] = {
      version: 1,
      revision: 99,
      scene: structuredClone(ninePropsScene),
    };
    const nineSnap = await f.snapshot(10);
    assert.equal(nineSnap.row.props.items.length, 9);
    await assert.rejects(
      () => f.call('canvas_studio_render', {
        ...nineSnap.wire,
        requestId: uid('render-9-props'),
        name: 'Blocked Over Cap Render',
      }),
      { code: 'STUDIO_PROP_LIMIT' }
    );
    assert.equal(renderSent, 0);
    f.host.data.business.workspace.canvasStudios[f.pid][f.scope.studioId] = {
      version: 1,
      revision: 1,
      scene: structuredClone(scene),
    };

    // 3. Unread canvas asset assetNodeId in prop.create.materialRef or prop.update.patch.materialRef rejects via assertRead
    const limitedSnap = await f.snapshot(1);
    const readNodeIds = new Set(limitedSnap.context.nodes.map(n => n.id));
    const unreadImg = [img1, img2].find(img => !readNodeIds.has(img.assetNodeId));
    assert.ok(unreadImg, 'expected one of the two imported nodes to be omitted from limit=1 page');

    await assert.rejects(
      () => f.call('canvas_studio_execute', {
        ...limitedSnap.wire,
        requestId: uid('unread-asset-create'),
        summary: 'create prop with unread asset',
        operations: [{
          type: 'prop.create',
          prop: { ...d.newProp(f.scope.studioId, 'Unread Asset Prop', 'prop-unread-asset'), materialRef: unreadImg.materialRef },
        }],
      }),
      { code: 'SNAPSHOT_TARGET_NOT_READ' }
    );
    await assert.rejects(
      () => f.call('canvas_studio_execute', {
        ...limitedSnap.wire,
        requestId: uid('unread-asset-update'),
        summary: 'update prop with unread asset',
        operations: [{
          type: 'prop.update',
          propId: existingProp.id,
          patch: { materialRef: unreadImg.materialRef },
        }],
      }),
      { code: 'SNAPSHOT_TARGET_NOT_READ' }
    );

    // 4. Extra unknown keys on lighting.set, backdrop.set, prop.create, prop.update, camera.set reject with MCP_SCHEMA
    snap = await f.snapshot(10);
    const revBeforeSchema = f.host.data.editRevision;
    const journalBeforeSchema = f.b.journal.rows.size;
    const extraKeyOps = [
      { type: 'lighting.set', patch: { power: 500, extra: 1 } },
      { type: 'lighting.set', patch: { power: 500 }, extraOp: true },
      { type: 'backdrop.set', patch: { color: '#ffffff', mode: 'hdr' } },
      { type: 'backdrop.set', patch: { color: '#ffffff' }, extraOp: true },
      { type: 'prop.create', prop: { ...d.newProp(f.scope.studioId, 'Extra', 'prop-ex'), extraProp: 1 } },
      { type: 'prop.create', prop: d.newProp(f.scope.studioId, 'ExtraOp', 'prop-ex-op'), extraOp: true },
      { type: 'prop.update', propId: existingProp.id, patch: { name: 'X', id: 'prop-2' } },
      { type: 'prop.update', propId: existingProp.id, patch: { name: 'X' }, extraOp: true },
      { type: 'camera.set', patch: { ratio: '16:9', extraCam: 1 } },
      { type: 'camera.set', patch: { ratio: '16:9' }, extraOp: true },
    ];
    for (const op of extraKeyOps) {
      await assert.rejects(
        () => f.call('canvas_studio_execute', {
          ...snap.wire,
          requestId: uid('schema-extra'),
          summary: 'reject extra key',
          operations: [op],
        }),
        /MCP_SCHEMA/
      );
    }

    // 5. Out-of-range numbers reject with MCP_SCHEMA
    const rangeOps = [
      { type: 'lighting.set', patch: { power: 2500 } },
      { type: 'lighting.set', patch: { ambient: -0.1 } },
      { type: 'prop.create', prop: { ...d.newProp(f.scope.studioId, 'ZeroScale', 'prop-zs'), scale: [0, 1, 1] } },
      { type: 'prop.create', prop: { ...d.newProp(f.scope.studioId, 'BigScale', 'prop-bs'), scale: [25, 1, 1] } },
      { type: 'prop.update', propId: existingProp.id, patch: { scale: [0, 1, 1] } },
      { type: 'prop.update', propId: existingProp.id, patch: { scale: [25, 1, 1] } },
    ];
    for (const op of rangeOps) {
      await assert.rejects(
        () => f.call('canvas_studio_execute', {
          ...snap.wire,
          requestId: uid('schema-range'),
          summary: 'reject range',
          operations: [op],
        }),
        /MCP_SCHEMA/
      );
    }
    assert.equal(f.host.data.editRevision, revBeforeSchema);
    assert.equal(f.b.journal.rows.size, journalBeforeSchema);

    // 6. HDR-lit scene (backdrop.lighting = true): canvas_studio_read reports backdrop.lighting === true, backdrop.set rejects with STUDIO_SOURCE_UNAVAILABLE
    const hdrScene = {
      ...scene,
      backdrop: {
        ...scene.backdrop,
        mode: 'color',
        lighting: true,
        hdr: { kind: 'hdr', id: 'hdr-1', name: 'studio.hdr', size: 1024, modified: 1 },
      },
    };
    f.host.data.business.workspace.canvasStudios[f.pid][f.scope.studioId] = {
      version: 1,
      revision: 2,
      scene: structuredClone(hdrScene),
    };
    const hdrSnap = await f.snapshot(10);
    assert.equal(hdrSnap.row.backdrop.lighting, true);
    await assert.rejects(
      () => f.call('canvas_studio_execute', {
        ...hdrSnap.wire,
        requestId: uid('hdr-block'),
        summary: 'blocked backdrop edit on HDR-lit scene',
        operations: [{ type: 'backdrop.set', patch: { color: '#112233' } }],
      }),
      { code: 'STUDIO_SOURCE_UNAVAILABLE' }
    );
  } finally {
    await f?.host.close().catch(() => {});
    cleanup();
  }
});

test('Test 5 (MCP / Review Focus #3): v2 box scene allows lighting.set, backdrop.set, camera.set, keeps sceneVersion === 2, and undoes cleanly', async () => {
  const { dir, cleanup } = createTempRoot();
  let f;
  try {
    const d = await loadDomain();
    f = await setupMcpFixture(path.join(dir, 't5'));
    const v2Scene = {
      ...d.defaultStage(),
      version: 2,
      subject: { kind: 'builtin', id: 'box' },
    };
    await f.studio.apply({ ...f.scope, requestId: uid('apply-v2'), expectedSceneRevision: 0, scene: v2Scene });

    const beforeSnap = await f.snapshot();
    assert.equal(beforeSnap.row.sceneVersion, 2);

    const execId = uid('v2-edit');
    const execRes = await f.call('canvas_studio_execute', {
      ...beforeSnap.wire,
      requestId: execId,
      summary: 'Update lighting, backdrop, and framing on v2 box scene',
      operations: [
        { type: 'lighting.set', patch: { position: [1.5, 4.0, 2.5], power: 680, ambient: 0.8 } },
        { type: 'backdrop.set', patch: { color: '#2b3a4a', show: true, ground: false } },
        { type: 'camera.set', patch: { target: [0.2, 0.9, 0.1], ratio: '16:9', focalLengthMm: 50 } },
      ],
    });
    assert.equal(execRes.status, 'applied');

    const afterEditSnap = await f.snapshot();
    assert.equal(afterEditSnap.row.sceneVersion, 2);
    assert.equal(afterEditSnap.row.lighting.power, 680);
    assert.equal(afterEditSnap.row.lighting.ambient, 0.8);
    assert.deepEqual(afterEditSnap.row.lighting.position, [1.5, 4.0, 2.5]);
    assert.equal(afterEditSnap.row.backdrop.color, '#2b3a4a');
    assert.equal(afterEditSnap.row.backdrop.ground, false);
    assert.deepEqual(afterEditSnap.row.camera.target, [0.2, 0.9, 0.1]);
    assert.equal(afterEditSnap.row.camera.ratio, '16:9');
    assert.equal(afterEditSnap.row.camera.focalLengthMm, 50);
    assert.equal((await f.studio.read(f.scope)).scene.props, undefined);

    const undoRes = await f.call('canvas_studio_undo', {
      ...afterEditSnap.wire,
      requestId: uid('v2-undo'),
      targetRequestId: execId,
      summary: 'Undo v2 staging edit',
    });
    assert.equal(undoRes.status, 'applied');

    const afterUndoSnap = await f.snapshot();
    assert.equal(afterUndoSnap.row.sceneVersion, 2);
    assert.deepEqual(afterUndoSnap.row.lighting, { ...v2Scene.light, ambient: v2Scene.ambient });
    assert.deepEqual(afterUndoSnap.row.backdrop, {
      mode: v2Scene.backdrop.mode,
      show: v2Scene.backdrop.show,
      color: v2Scene.backdrop.color,
      ground: v2Scene.backdrop.ground,
      lighting: v2Scene.backdrop.lighting,
    });
    assert.deepEqual(afterUndoSnap.row.camera.target, v2Scene.target);
    assert.equal(afterUndoSnap.row.camera.ratio, v2Scene.ratio);
    assert.equal(afterUndoSnap.row.camera.focalLengthMm, v2Scene.camera.focalLengthMm);
  } finally {
    await f?.host.close().catch(() => {});
    cleanup();
  }
});

test('Test 6 (MCP / Review Focus #2): conditional undo & redo of prop.remove with missing media and later unrelated prop edit + session_info', async () => {
  const { dir, cleanup } = createTempRoot();
  let f;
  try {
    const d = await loadDomain();
    f = await setupMcpFixture(path.join(dir, 't6'));
    const { m, materialRef } = await importSyntheticPngOffline(f.host, 'Removable Prop Ref', 99);

    const propA = { ...d.newProp(f.scope.studioId, 'Hero Bottle', 'prop-a', 'cylinder', [0.1, 0.6, 0.1]), materialRef };
    const propB = d.newProp(f.scope.studioId, 'Plinth', 'prop-b', 'box', [-0.3, 0.25, 0]);
    const scene = {
      ...d.defaultStage(),
      version: 3,
      subject: { kind: 'builtin', id: 'person' },
      people: { version: 1, sceneId: f.scope.studioId, persons: [] },
      props: [propA, propB],
    };
    await f.studio.apply({ ...f.scope, requestId: uid('apply-two-props'), expectedSceneRevision: 0, scene });

    const snap1 = await f.snapshot();
    const removeReqId = uid('remove-prop-a');
    const removed = await f.call('canvas_studio_execute', {
      ...snap1.wire,
      requestId: removeReqId,
      summary: 'Remove Hero Bottle',
      operations: [{ type: 'prop.remove', propId: 'prop-a' }],
    });
    assert.equal(removed.status, 'applied');

    const contentPath = f.host.active().repo.contentPath(m);
    const missingPath = `${contentPath}.missing`;
    fs.renameSync(contentPath, missingPath);
    try {
      const snap2 = await f.snapshot();
      const editB = await f.call('canvas_studio_execute', {
        ...snap2.wire,
        requestId: uid('edit-prop-b'),
        summary: 'Update Plinth after removing Hero Bottle',
        operations: [{ type: 'prop.update', propId: 'prop-b', patch: { name: 'Plinth Renamed', color: '#112233' } }],
      });
      assert.equal(editB.status, 'applied');

      const snap3 = await f.snapshot();
      const undoReqId = uid('undo-remove-prop-a');
      const undone = await f.call('canvas_studio_undo', {
        ...snap3.wire,
        requestId: undoReqId,
        targetRequestId: removeReqId,
        summary: 'Restore Hero Bottle while preserving Plinth edit',
      });
      assert.equal(undone.status, 'applied');

      const snapAfterUndo = await f.snapshot();
      assert.deepEqual(snapAfterUndo.row.props.items.map(p => p.id), ['prop-a', 'prop-b']);
      assert.deepEqual(snapAfterUndo.row.props.items[0], propA);
      assert.equal(snapAfterUndo.row.props.items[1].name, 'Plinth Renamed');
      assert.equal(snapAfterUndo.row.props.items[1].color, '#112233');
      assert.deepEqual(snapAfterUndo.row.propMaterialStatus.find(s => s.propId === 'prop-a'), {
        propId: 'prop-a',
        available: false,
        kind: 'fixed-image-reference',
        code: 'STUDIO_REFERENCE_UNAVAILABLE',
        message: '道具參考圖缺失或損壞；固定身份、坐標與預期版本保留，未改用其他素材。',
      });

      const redone = await f.call('canvas_studio_undo', {
        ...snapAfterUndo.wire,
        requestId: uid('redo-remove-prop-a'),
        targetRequestId: undoReqId,
        summary: 'Redo Hero Bottle removal',
      });
      assert.equal(redone.status, 'applied');

      const snapAfterRedo = await f.snapshot();
      assert.deepEqual(snapAfterRedo.row.props.items.map(p => p.id), ['prop-b']);
      assert.equal(snapAfterRedo.row.props.items[0].name, 'Plinth Renamed');
      assert.equal(snapAfterRedo.row.props.items[0].color, '#112233');
    } finally {
      if (fs.existsSync(missingPath) && !fs.existsSync(contentPath)) {
        fs.renameSync(missingPath, contentPath);
      }
    }

    const info = await f.b.query(f.session, 'session_info', {});
    assert.equal(info.studioSpatial.contract, 'studio-spatial/1');
    assert.equal(info.studioSpatial.maximumPersons, 4);
    assert.equal(info.studioSpatial.maximumProps, 8);
    assert.equal(info.studioSpatial.lightingControl, true);
    assert.equal(info.studioSpatial.backdropControl, true);
  } finally {
    await f?.host.close().catch(() => {});
    cleanup();
  }
});
