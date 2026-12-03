'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const { UnifiedService } = require('../desktop/unified-service.cjs');
const { UnifiedRepository } = require('../desktop/unified-repository.cjs');
const { StudioService, studioOwner } = require('../desktop/studio-service.cjs');
const { hash } = require('../desktop/media.cjs');

const uid = p => `${p}-${crypto.randomUUID()}`;

function createTempRoot() {
  const parent = process.env.AICG_TEST_ROOT || os.tmpdir();
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(parent), 'aicg-studio-lp-'));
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

async function setupStudioFixture(rootDir) {
  const host = new UnifiedService(rootDir);
  try {
    await host.init();
    const pid = uid('project');
    await host.workspaceCommand({
      commandId: uid('cmd'),
      expectedRevision: host.data.editRevision,
      operation: { type: 'project-create', id: pid, name: 'Studio Lighting Props Test', description: 'offline service fixture' },
    });
    await host.selectProject(pid);
    const studio = new StudioService(host);
    await studio.ready;
    const scope = { owner: studioOwner(host), studioId: `studio-${pid}` };
    return { host, studio, scope, pid };
  } catch (e) {
    await host.close().catch(() => {});
    throw e;
  }
}

async function importSyntheticPngOffline(host, label = 'Prop Ref PNG') {
  const s = host.active();
  const pngBytes = makeTinyPng(42, 16, 16);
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
  s.commandContext = { actor: 'offline-studio-test' };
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
  const [spatial, state, validation] = await Promise.all([
    import('../studio-domain/spatial-state.mjs'),
    import('../studio-domain/state.mjs'),
    import('../studio-domain/studio-validation.mjs'),
  ]);
  return { ...spatial, ...state, ...validation };
}

function baseV2(subjectId = 'box', domain) {
  return {
    ...domain.defaultStage(),
    version: 2,
    subject: { kind: 'builtin', id: subjectId },
  };
}

function baseV3(domain, sceneId = 'scene-1', persons = []) {
  return {
    ...domain.defaultStage(),
    version: 3,
    subject: { kind: 'builtin', id: 'person' },
    people: { version: 1, sceneId, persons },
  };
}

test('spatialContract, newProp defaults, prop CRUD on 0-person v3 scene and validScene', async () => {
  const d = await loadDomain();
  assert.equal(d.spatialContract.id, 'studio-spatial/1');
  assert.equal(d.spatialContract.maximumPersons, 4);
  assert.equal(d.spatialContract.maximumProps, 8);
  assert.equal(d.spatialContract.propEuler, 'YXZ-degrees');
  assert.equal(d.spatialContract.propOrigin, 'center');
  assert.equal(d.spatialContract.propUnitSize, 1);
  assert.deepEqual(d.spatialContract.propScaleRange, [0.01, 20]);
  assert.deepEqual(d.spatialContract.propShapes, ['box', 'cylinder', 'sphere']);

  const createdDefault = d.newProp('scene-1', 'Perfume', 'prop-1');
  assert.deepEqual(createdDefault, {
    id: 'prop-1',
    sceneId: 'scene-1',
    name: 'Perfume',
    shape: 'box',
    position: [0, 0.5, 0],
    rotation: [0, 0, 0],
    scale: [0.25, 0.25, 0.25],
    color: '#e5a93c',
    materialRef: null,
  });

  const s0 = baseV2('person', d);
  const bottle = { ...d.newProp('scene-1', 'Bottle', 'p-box', 'box', [0.1, 0.8, 0.2]), scale: [0.08, 0.16, 0.05] };
  const stand = d.newProp('scene-1', 'Stand', 'p-cyl', 'cylinder', [0, 0.5, 0]);
  const orb = d.newProp('scene-1', 'Orb', 'p-sph', 'sphere', [-0.3, 0.2, 0]);

  const s1 = d.spatialOperations(s0, 'scene-1', [
    { type: 'cast.initialize' },
    { type: 'prop.create', prop: bottle },
    { type: 'prop.create', prop: stand },
    { type: 'prop.create', prop: orb },
  ]);
  assert.equal(s1.version, 3);
  assert.equal(s1.people.persons.length, 0);
  assert.equal(s1.props.length, 3);
  assert.deepEqual(s1.props[0].scale, [0.08, 0.16, 0.05]);
  assert.deepEqual(d.spatialIssues(s1), []);
  assert.doesNotThrow(() => d.validScene(s1));

  const ref = { assetNodeId: 'asset-1', mediaVersionId: 'mv-1', sha256: 'a'.repeat(64) };
  const s2 = d.spatialOperations(s1, 'scene-1', [
    {
      type: 'prop.update',
      propId: 'p-box',
      patch: {
        name: 'Luxury Bottle',
        shape: 'cylinder',
        position: [0.2, 0.9, 0.1],
        rotation: [10, 45, -5],
        scale: [0.01, 20, 0.5],
        color: '#112233',
        materialRef: ref,
      },
    },
  ]);
  assert.equal(s2.props[0].name, 'Luxury Bottle');
  assert.equal(s2.props[0].shape, 'cylinder');
  assert.deepEqual(s2.props[0].materialRef, ref);
  assert.doesNotThrow(() => d.validScene(s2));

  const s3 = d.spatialOperations(s2, 'scene-1', [{ type: 'prop.remove', propId: 'p-cyl' }]);
  assert.deepEqual(s3.props.map(p => p.id), ['p-box', 'p-sph']);
  assert.doesNotThrow(() => d.validScene(s3));

  const historical = baseV3(d);
  assert.equal(historical.props, undefined);
  assert.deepEqual(d.spatialIssues(historical), []);
  assert.doesNotThrow(() => d.validScene(historical));
  assert.doesNotThrow(() => d.assertPropCapacity(historical));
});

test('lighting.set, backdrop.set, and camera.set (target + ratio) work on v3, v2 (box & person), and v1 with strict v1/v2 undo', async () => {
  const d = await loadDomain();

  const v3 = baseV3(d);
  const v3Next = d.spatialOperations(v3, 'scene-1', [
    { type: 'lighting.set', patch: { position: [2, 5, 3], rotation: [10, 20, 0], aim: 'free', power: 800, ambient: 0.75 } },
    { type: 'backdrop.set', patch: { color: '#1a2b3c', show: false, ground: false } },
    { type: 'camera.set', patch: { position: [1, 2, 4], rotation: [0, 15, 0], aim: 'target', focalLengthMm: 85, target: [0.2, 1.1, 0.1], ratio: '3:4' } },
  ]);
  assert.equal(v3Next.version, 3);
  assert.equal(v3Next.props, undefined);
  assert.deepEqual(v3Next.light, { position: [2, 5, 3], rotation: [10, 20, 0], aim: 'free', power: 800 });
  assert.equal(v3Next.ambient, 0.75);
  assert.equal(v3Next.backdrop.color, '#1a2b3c');
  assert.equal(v3Next.backdrop.show, false);
  assert.equal(v3Next.backdrop.ground, false);
  assert.deepEqual(v3Next.target, [0.2, 1.1, 0.1]);
  assert.equal(v3Next.ratio, '3:4');
  assert.equal(v3Next.camera.focalLengthMm, 85);
  assert.doesNotThrow(() => d.validScene(v3Next));

  for (const [version, subjectId] of [[2, 'box'], [2, 'person'], [1, 'cylinder']]) {
    const before = { ...d.defaultStage(), version, subject: { kind: 'builtin', id: subjectId } };
    const after = d.spatialOperations(before, 'scene-ignored', [
      { type: 'lighting.set', patch: { power: 520, ambient: 0.9 } },
      { type: 'backdrop.set', patch: { color: '#fafafa', ground: false } },
      { type: 'camera.set', patch: { target: [0.1, 0.8, 0], ratio: '9:16' } },
    ]);
    assert.equal(after.version, version);
    assert.deepEqual(after.subject, { kind: 'builtin', id: subjectId });
    assert.equal(after.people, undefined);
    assert.equal(after.props, undefined);
    assert.equal(after.light.power, 520);
    assert.equal(after.ambient, 0.9);
    assert.equal(after.backdrop.color, '#fafafa');
    assert.equal(after.backdrop.ground, false);
    assert.deepEqual(after.target, [0.1, 0.8, 0]);
    assert.equal(after.ratio, '9:16');
    assert.doesNotThrow(() => d.validScene(after));

    const undone = d.revertSpatial(after, before, after);
    assert.deepEqual(undone, before);

    const edited = d.spatialOperations(after, 'scene-ignored', [{ type: 'lighting.set', patch: { ambient: 0.4 } }]);
    assert.throws(() => d.revertSpatial(edited, before, after), /STUDIO_UNDO_CONFLICT/);
  }
});

test('Review Focus #1: batch moving target onto old light/camera position while moving light/camera away succeeds; final < 0.05 rejects atomically', async () => {
  const d = await loadDomain();
  const base = baseV3(d);
  const oldLightPos = [...base.light.position];
  const oldCamPos = [...base.camera.position];

  const movedLight = d.spatialOperations(base, 'scene-1', [
    { type: 'camera.set', patch: { target: oldLightPos } },
    { type: 'lighting.set', patch: { position: [1, 5, 3], aim: 'target' } },
  ]);
  assert.deepEqual(movedLight.target, oldLightPos);
  assert.deepEqual(movedLight.light.position, [1, 5, 3]);

  const movedCam = d.spatialOperations(base, 'scene-1', [
    { type: 'camera.set', patch: { target: oldCamPos, position: [2, 2.8, 5] } },
    { type: 'lighting.set', patch: { position: [0, 5, 0], aim: 'target' } },
  ]);
  assert.deepEqual(movedCam.target, oldCamPos);
  assert.deepEqual(movedCam.camera.position, [2, 2.8, 5]);

  const snapshot = structuredClone(base);
  assert.throws(
    () =>
      d.spatialOperations(base, 'scene-1', [
        { type: 'lighting.set', patch: { power: 500, position: [0, 1.02, 0], aim: 'target' } },
      ]),
    /STUDIO_SPATIAL_INVALID/
  );
  assert.deepEqual(base, snapshot);

  assert.throws(
    () =>
      d.spatialOperations(base, 'scene-1', [
        { type: 'camera.set', patch: { target: [0, 1, 0], position: [0, 1.04, 0] } },
      ]),
    /STUDIO_SPATIAL_INVALID/
  );
  assert.deepEqual(base, snapshot);

  // Free-aim light is allowed to coincide with target as long as camera stays >= 0.05 away.
  const freeLight = d.spatialOperations(base, 'scene-1', [
    { type: 'lighting.set', patch: { aim: 'free', position: [...base.target] } },
  ]);
  assert.equal(freeLight.light.aim, 'free');
});

test('Review Focus #4: atomic rejection of invalid scale, duplicate ID, foreign sceneId, 9th prop, v2 props, HDR/image backdrop, out-of-range lighting/ratio/color', async () => {
  const d = await loadDomain();
  const base = baseV3(d);
  const snap = structuredClone(base);

  for (const badScale of [[0, 1, 1], [-0.1, 1, 1], [20.01, 1, 1], [NaN, 1, 1], [1, Infinity, 1]]) {
    assert.throws(
      () =>
        d.spatialOperations(base, 'scene-1', [
          { type: 'prop.create', prop: { ...d.newProp('scene-1', 'Bad', 'p-bad'), scale: badScale } },
        ]),
      /STUDIO_SPATIAL_INVALID/
    );
    assert.deepEqual(base, snap);
  }

  const withOne = d.spatialOperations(base, 'scene-1', [
    { type: 'prop.create', prop: d.newProp('scene-1', 'One', 'p-1') },
  ]);
  const withOneSnap = structuredClone(withOne);

  for (const badScale of [[0, 1, 1], [-0.1, 1, 1], [20.01, 1, 1], [NaN, 1, 1]]) {
    assert.throws(
      () => d.spatialOperations(withOne, 'scene-1', [{ type: 'prop.update', propId: 'p-1', patch: { scale: badScale } }]),
      /STUDIO_SPATIAL_INVALID/
    );
    assert.deepEqual(withOne, withOneSnap);
  }

  assert.throws(
    () => d.spatialOperations(withOne, 'scene-1', [{ type: 'prop.create', prop: d.newProp('scene-1', 'Dup', 'p-1') }]),
    /STUDIO_PROP_DUPLICATE/
  );
  assert.throws(
    () => d.spatialOperations(base, 'scene-1', [{ type: 'prop.create', prop: d.newProp('other-scene', 'Foreign', 'p-foreign') }]),
    /STUDIO_SPATIAL_INVALID/
  );
  assert.throws(
    () => d.spatialOperations(base, 'scene-1', [{ type: 'prop.update', propId: 'missing', patch: { name: 'X' } }]),
    /STUDIO_PROP_MISSING/
  );
  assert.throws(
    () => d.spatialOperations(base, 'scene-1', [{ type: 'prop.remove', propId: 'missing' }]),
    /STUDIO_PROP_MISSING/
  );

  // Build 8 props and verify 9th rejects atomically (even when preceded by valid ops)
  const eight = d.spatialOperations(
    base,
    'scene-1',
    Array.from({ length: 8 }, (_, i) => ({ type: 'prop.create', prop: d.newProp('scene-1', `Prop ${i}`, `p-${i}`) }))
  );
  assert.equal(eight.props.length, 8);
  const eightSnap = structuredClone(eight);
  assert.throws(
    () =>
      d.spatialOperations(eight, 'scene-1', [
        { type: 'prop.update', propId: 'p-0', patch: { name: 'Must not commit' } },
        { type: 'prop.create', prop: d.newProp('scene-1', 'Ninth', 'p-8') },
      ]),
    { code: 'STUDIO_PROP_LIMIT' }
  );
  assert.deepEqual(eight, eightSnap);

  // Historical >8 props remains readable by spatialIssues, blocked by assertPropCapacity
  const nineDirect = { ...eight, props: [...eight.props, d.newProp('scene-1', 'Nine', 'p-8')] };
  assert.deepEqual(d.spatialIssues(nineDirect), []);
  assert.throws(() => d.assertPropCapacity(nineDirect), { code: 'STUDIO_PROP_LIMIT' });

  // Props forbidden on v2
  const v2WithProps = { ...baseV2('box', d), props: [] };
  assert.ok(d.spatialIssues(v2WithProps).length > 0);
  assert.throws(() => d.validScene(v2WithProps), /SCENE_DRAFT_INVALID/);
  assert.throws(
    () => d.spatialOperations(baseV2('box', d), 'scene-1', [{ type: 'prop.create', prop: d.newProp('scene-1', 'V2', 'p-v2') }]),
    /STUDIO_PEOPLE_REQUIRED/
  );

  // backdrop.set blocked on HDR / image / HDR-lighting
  const hdrScene = { ...base, backdrop: { ...base.backdrop, mode: 'hdr', hdr: { kind: 'hdr', id: 'h1', name: 'a.hdr', size: 100, modified: 1 } } };
  const imageScene = { ...base, backdrop: { ...base.backdrop, mode: 'image', image: { kind: 'image', id: 'i1', name: 'a.png', size: 100, modified: 1 } } };
  const hdrLitColorScene = { ...base, backdrop: { ...base.backdrop, mode: 'color', lighting: true, hdr: { kind: 'hdr', id: 'h1', name: 'a.hdr', size: 100, modified: 1 } } };
  for (const blocked of [hdrScene, imageScene, hdrLitColorScene]) {
    assert.throws(
      () => d.spatialOperations(blocked, 'scene-1', [{ type: 'backdrop.set', patch: { color: '#ffffff' } }]),
      { code: 'STUDIO_SOURCE_UNAVAILABLE' }
    );
  }

  // Lighting, ambient, ratio, hex color, focal length, and schema rejections
  for (const op of [
    { type: 'lighting.set', patch: { power: 2001 } },
    { type: 'lighting.set', patch: { power: -1 } },
    { type: 'lighting.set', patch: { ambient: 2.1 } },
    { type: 'lighting.set', patch: { ambient: -0.1 } },
    { type: 'camera.set', patch: { ratio: '21:9' } },
    { type: 'camera.set', patch: { focalLengthMm: 17 } },
    { type: 'camera.set', patch: { focalLengthMm: 136 } },
    { type: 'backdrop.set', patch: { color: 'not-hex' } },
    { type: 'prop.create', prop: { ...d.newProp('scene-1', 'BadColor', 'p-c'), color: '#12345' } },
    { type: 'prop.create', prop: { ...d.newProp('scene-1', 'BadShape', 'p-s'), shape: 'cone' } },
  ]) {
    assert.throws(() => d.spatialOperations(base, 'scene-1', [op]), /STUDIO_SPATIAL_INVALID/);
    assert.deepEqual(base, snap);
  }

  assert.throws(() => d.spatialOperations(base, 'scene-1', [{ type: 'lighting.set', patch: {} }]), /STUDIO_LIGHTING_PATCH/);
  assert.throws(() => d.spatialOperations(base, 'scene-1', [{ type: 'backdrop.set', patch: { mode: 'hdr' } }]), /STUDIO_BACKDROP_PATCH/);
  assert.throws(() => d.spatialOperations(withOne, 'scene-1', [{ type: 'prop.update', propId: 'p-1', patch: { id: 'p-2' } }]), /STUDIO_PROP_PATCH/);
  assert.throws(() => d.spatialOperations(base, 'scene-1', [{ type: 'camera.set', patch: { unknownKey: 1 } }]), /STUDIO_CAMERA_PATCH/);
  assert.throws(() => d.spatialOperations(base, 'scene-1', [{ type: 'prop.create', prop: d.newProp('scene-1', 'Extra', 'p-ex'), extra: 1 }]), /STUDIO_PROP_SCHEMA/);

  // Invalid materialRef, bounds, ID, name, and 2 MiB combined JSON budget
  for (const prop of [
    { ...d.newProp('scene-1', 'BadMat', 'p-m1'), materialRef: { assetNodeId: 'a1', mediaVersionId: 'v1', sha256: 'not-sha' } },
    { ...d.newProp('scene-1', 'BadPos', 'p-pos'), position: [100001, 0, 0] },
    { ...d.newProp('scene-1', 'BadRot', 'p-rot'), rotation: [0, NaN, 0] },
    { ...d.newProp('scene-1', '   ', 'p-name') },
    { ...d.newProp('scene-1', 'BadId', 'bad id') },
  ]) {
    assert.throws(() => d.spatialOperations(base, 'scene-1', [{ type: 'prop.create', prop }]), /STUDIO_SPATIAL_INVALID/);
  }
  // Combined people + props > 2 MiB rejects even when people alone is under 2 MiB
  const over2MiB = structuredClone(base);
  over2MiB.people.persons.push({ ...d.newPerson('scene-1', 'Long', 'p-long'), identity: 'x'.repeat(2 * 1024 * 1024 - 1200) });
  assert.ok(new TextEncoder().encode(JSON.stringify(over2MiB.people)).length <= d.spatialContract.jsonBytes);
  over2MiB.props = Array.from({ length: 8 }, (_, i) => d.newProp('scene-1', 'P'.repeat(160), `prop-over-${i}`));
  assert.ok(d.spatialIssues(over2MiB).some(msg => msg.includes('2MiB')));

  // Boundary successes: power 0/2000, ambient 0/2, focalLengthMm 18/135, all 5 ratios, scale [0.01, 20, 1]
  for (const ratio of ['1:1', '4:3', '3:4', '16:9', '9:16']) {
    const ok = d.spatialOperations(base, 'scene-1', [
      { type: 'lighting.set', patch: { power: ratio === '1:1' ? 0 : 2000, ambient: ratio === '1:1' ? 0 : 2 } },
      { type: 'camera.set', patch: { ratio, focalLengthMm: ratio === '1:1' ? 18 : 135 } },
      { type: 'prop.create', prop: { ...d.newProp('scene-1', 'Edge', 'p-edge'), scale: [0.01, 20, 1] } },
    ]);
    assert.equal(ok.ratio, ratio);
    assert.doesNotThrow(() => d.validScene(ok));
  }
});

test('revertSpatial: per-prop-ID, lighting, backdrop, and framing conditional undo preserves unrelated edits', async () => {
  const d = await loadDomain();
  const s0 = baseV3(d);

  // 1. Undoing first prop.create restores props === undefined
  const propA = d.newProp('scene-1', 'Prop A', 'prop-a');
  const afterCreateA = d.spatialOperations(s0, 'scene-1', [{ type: 'prop.create', prop: propA }]);
  assert.equal(afterCreateA.props.length, 1);
  const undoneCreateA = d.revertSpatial(afterCreateA, s0, afterCreateA);
  assert.equal(undoneCreateA.props, undefined);
  assert.deepEqual(undoneCreateA, s0);

  // 2. Update Prop A position, then later edit Prop B color + Prop A name -> undo first op preserves Prop A name & Prop B color
  const propB = d.newProp('scene-1', 'Prop B', 'prop-b', 'cylinder', [1, 0.5, 0]);
  const sWithBoth = d.spatialOperations(s0, 'scene-1', [
    { type: 'prop.create', prop: propA },
    { type: 'prop.create', prop: propB },
  ]);
  const afterMoveA = d.spatialOperations(sWithBoth, 'scene-1', [
    { type: 'prop.update', propId: 'prop-a', patch: { position: [2, 0.5, -1] } },
  ]);
  const afterLaterEdits = d.spatialOperations(afterMoveA, 'scene-1', [
    { type: 'prop.update', propId: 'prop-b', patch: { color: '#00ffaa' } },
    { type: 'prop.update', propId: 'prop-a', patch: { name: 'Prop A Renamed' } },
  ]);
  const undoneMoveA = d.revertSpatial(afterLaterEdits, sWithBoth, afterMoveA);
  assert.deepEqual(undoneMoveA.props.find(p => p.id === 'prop-a').position, [0, 0.5, 0]);
  assert.equal(undoneMoveA.props.find(p => p.id === 'prop-a').name, 'Prop A Renamed');
  assert.equal(undoneMoveA.props.find(p => p.id === 'prop-b').color, '#00ffaa');

  // 3. Same-field conflict on Prop A throws STUDIO_UNDO_CONFLICT
  const conflictA = d.spatialOperations(afterMoveA, 'scene-1', [
    { type: 'prop.update', propId: 'prop-a', patch: { position: [5, 0.5, 0] } },
  ]);
  assert.throws(() => d.revertSpatial(conflictA, sWithBoth, afterMoveA), /STUDIO_UNDO_CONFLICT/);

  // 4. Removing Prop A (at index 0), editing Prop B, then undoing re-inserts Prop A at index 0 while preserving Prop B edit
  const afterRemoveA = d.spatialOperations(sWithBoth, 'scene-1', [{ type: 'prop.remove', propId: 'prop-a' }]);
  const afterEditB = d.spatialOperations(afterRemoveA, 'scene-1', [
    { type: 'prop.update', propId: 'prop-b', patch: { scale: [0.5, 0.5, 0.5] } },
  ]);
  const undoneRemoveA = d.revertSpatial(afterEditB, sWithBoth, afterRemoveA);
  assert.deepEqual(undoneRemoveA.props.map(p => p.id), ['prop-a', 'prop-b']);
  assert.deepEqual(undoneRemoveA.props[0], propA);
  assert.deepEqual(undoneRemoveA.props[1].scale, [0.5, 0.5, 0.5]);

  // 5. Lighting, backdrop, and framing conditional undo preserves unrelated edits to people/props/camera/other lighting
  const person = d.newPerson('scene-1', 'Model', 'person-1');
  const rich = d.spatialOperations(sWithBoth, 'scene-1', [{ type: 'person.create', person }]);
  const afterLightingBackdrop = d.spatialOperations(rich, 'scene-1', [
    { type: 'lighting.set', patch: { power: 900, ambient: 0.8 } },
    { type: 'backdrop.set', patch: { color: '#223344', ground: false } },
  ]);
  const afterUnrelated = d.spatialOperations(afterLightingBackdrop, 'scene-1', [
    { type: 'lighting.set', patch: { position: [-2, 6, 4] } },
    { type: 'backdrop.set', patch: { show: false } },
    { type: 'camera.set', patch: { target: [0.3, 1.2, 0], ratio: '16:9' } },
    { type: 'person.update', personId: 'person-1', patch: { name: 'Model Edited' } },
    { type: 'prop.update', propId: 'prop-a', patch: { color: '#ffffff' } },
  ]);
  const undoneLB = d.revertSpatial(afterUnrelated, rich, afterLightingBackdrop);
  assert.equal(undoneLB.light.power, rich.light.power);
  assert.equal(undoneLB.ambient, rich.ambient);
  assert.equal(undoneLB.backdrop.color, rich.backdrop.color);
  assert.equal(undoneLB.backdrop.ground, rich.backdrop.ground);
  assert.deepEqual(undoneLB.light.position, [-2, 6, 4]);
  assert.equal(undoneLB.backdrop.show, false);
  assert.deepEqual(undoneLB.target, [0.3, 1.2, 0]);
  assert.equal(undoneLB.ratio, '16:9');
  assert.equal(undoneLB.people.persons[0].name, 'Model Edited');
  assert.equal(undoneLB.props.find(p => p.id === 'prop-a').color, '#ffffff');

  // Same-field conflict on lighting / backdrop throws STUDIO_UNDO_CONFLICT
  const conflictLight = d.spatialOperations(afterLightingBackdrop, 'scene-1', [
    { type: 'lighting.set', patch: { power: 1200 } },
  ]);
  assert.throws(() => d.revertSpatial(conflictLight, rich, afterLightingBackdrop), /STUDIO_UNDO_CONFLICT/);

  // 6. Undoing creation of Prop A after Prop B was added preserves Prop B; explicit empty props: [] stays [] when undone
  const afterCreateB = d.spatialOperations(afterCreateA, 'scene-1', [{ type: 'prop.create', prop: propB }]);
  const undoneCreateAKeepB = d.revertSpatial(afterCreateB, s0, afterCreateA);
  assert.deepEqual(undoneCreateAKeepB.props, [propB]);

  const sEmptyProps = { ...s0, props: [] };
  const afterFromEmpty = d.spatialOperations(sEmptyProps, 'scene-1', [{ type: 'prop.create', prop: propA }]);
  const undoneFromEmpty = d.revertSpatial(afterFromEmpty, sEmptyProps, afterFromEmpty);
  assert.deepEqual(undoneFromEmpty.props, []);
});

test('Test A: StudioService prop.materialRef pinning, missing/corrupt asset resilience, and Review Focus #2 undo', async () => {
  const { dir, cleanup } = createTempRoot();
  let host;
  try {
    const d = await loadDomain();
    const fixture = await setupStudioFixture(path.join(dir, 'studio'));
    host = fixture.host;
    const { studio, scope } = fixture;

    const { m, pngBytes, materialRef } = await importSyntheticPngOffline(host, 'Prop Texture');
    const prop1 = { ...d.newProp(scope.studioId, 'Hero Bottle', 'prop-1', 'cylinder', [0.1, 0.5, 0.2]), materialRef };
    const prop2 = d.newProp(scope.studioId, 'Stand Box', 'prop-2', 'box', [-0.4, 0.25, 0]);

    let r = await studio.mutate({
      ...scope,
      requestId: uid('init'),
      expectedSceneRevision: 0,
      operations: [
        { type: 'cast.initialize' },
        { type: 'prop.create', prop: prop1 },
        { type: 'prop.create', prop: prop2 },
      ],
    });
    assert.deepEqual(r.propsStatus, [
      { propId: prop1.id, available: true, kind: 'fixed-image-reference' },
      { propId: prop2.id, available: true, kind: 'builtin' },
    ]);

    const expectedProp1 = structuredClone(r.scene.props.find(p => p.id === prop1.id));
    const contentPath = host.active().repo.contentPath(m);
    const missingPath = `${contentPath}.missing`;

    fs.renameSync(contentPath, missingPath);
    try {
      const readMissing = await studio.read(scope);
      assert.deepEqual(readMissing.propsStatus, [
        {
          propId: prop1.id,
          available: false,
          kind: 'fixed-image-reference',
          code: 'STUDIO_REFERENCE_UNAVAILABLE',
          message: '道具參考圖缺失或損壞；固定身份、坐標與預期版本保留，未改用其他素材。',
        },
        { propId: prop2.id, available: true, kind: 'builtin' },
      ]);
      assert.deepEqual(readMissing.scene.props.find(p => p.id === prop1.id), expectedProp1);

      await assert.rejects(
        () => studio.mutate({
          ...scope,
          requestId: uid('bind-missing'),
          expectedSceneRevision: readMissing.sceneRevision,
          operations: [{ type: 'prop.update', propId: prop2.id, patch: { materialRef } }],
        }),
        err => ['MEDIA_MISSING', 'MEDIA_CORRUPT', 'STUDIO_REFERENCE'].includes(err.code)
      );
      await assert.rejects(
        () => studio.mutate({
          ...scope,
          requestId: uid('bind-bad-id'),
          expectedSceneRevision: readMissing.sceneRevision,
          operations: [{
            type: 'prop.update',
            propId: prop2.id,
            patch: { materialRef: { assetNodeId: 'missing-node', mediaVersionId: 'missing-mv', sha256: 'b'.repeat(64) } },
          }],
        }),
        { code: 'STUDIO_REFERENCE' }
      );

      r = await studio.mutate({
        ...scope,
        requestId: uid('update-p2'),
        expectedSceneRevision: readMissing.sceneRevision,
        operations: [{ type: 'prop.update', propId: prop2.id, patch: { name: 'Stand Edited' } }],
      });
      assert.equal(r.scene.props.find(p => p.id === prop2.id).name, 'Stand Edited');
      assert.deepEqual(r.scene.props.find(p => p.id === prop1.id), expectedProp1);

      const removed = await studio.mutate({
        ...scope,
        requestId: uid('remove-p1'),
        expectedSceneRevision: r.sceneRevision,
        operations: [{ type: 'prop.remove', propId: prop1.id }],
      });
      assert.deepEqual(removed.scene.props.map(p => p.id), [prop2.id]);

      const afterLaterP2 = await studio.mutate({
        ...scope,
        requestId: uid('update-p2-later'),
        expectedSceneRevision: removed.sceneRevision,
        operations: [{ type: 'prop.update', propId: prop2.id, patch: { color: '#112233' } }],
      });

      const undone = await studio.undo({
        ...scope,
        requestId: uid('undo-remove-p1'),
        expectedSceneRevision: afterLaterP2.sceneRevision,
        targetRequestId: removed.receipt.requestId,
      });
      assert.deepEqual(undone.scene.props.find(p => p.id === prop1.id), expectedProp1);
      assert.deepEqual(undone.propsStatus.find(s => s.propId === prop1.id), {
        propId: prop1.id,
        available: false,
        kind: 'fixed-image-reference',
        code: 'STUDIO_REFERENCE_UNAVAILABLE',
        message: '道具參考圖缺失或損壞；固定身份、坐標與預期版本保留，未改用其他素材。',
      });
      const prop2AfterUndo = undone.scene.props.find(p => p.id === prop2.id);
      assert.equal(prop2AfterUndo.name, 'Stand Edited');
      assert.equal(prop2AfterUndo.color, '#112233');
    } finally {
      if (fs.existsSync(missingPath) && !fs.existsSync(contentPath)) {
        fs.renameSync(missingPath, contentPath);
      }
    }

    const restoredRead = await studio.read(scope);
    assert.deepEqual(restoredRead.propsStatus.find(s => s.propId === prop1.id), {
      propId: prop1.id,
      available: true,
      kind: 'fixed-image-reference',
    });

    try {
      fs.writeFileSync(contentPath, Buffer.from('corrupt-prop-reference-bytes'));
      const corruptRead = await studio.read(scope);
      assert.deepEqual(corruptRead.propsStatus.find(s => s.propId === prop1.id), {
        propId: prop1.id,
        available: false,
        kind: 'fixed-image-reference',
        code: 'STUDIO_REFERENCE_UNAVAILABLE',
        message: '道具參考圖缺失或損壞；固定身份、坐標與預期版本保留，未改用其他素材。',
      });
      assert.deepEqual(corruptRead.scene.props.find(p => p.id === prop1.id), expectedProp1);
    } finally {
      fs.writeFileSync(contentPath, pngBytes);
    }

    const finalRead = await studio.read(scope);
    assert.equal(finalRead.propsStatus.find(s => s.propId === prop1.id).available, true);
  } finally {
    await host?.close().catch(() => {});
    cleanup();
  }
});

test('Test B: C7 save, reopen, backup, and restore preserve v3 people/props/lighting/camera byte-for-byte and keep historical props undefined', async () => {
  const { dir, cleanup } = createTempRoot();
  let host;
  let closed = false;
  try {
    const d = await loadDomain();
    const home = path.join(dir, 'home');
    const fixture = await setupStudioFixture(home);
    host = fixture.host;
    const { studio, scope, pid } = fixture;

    const { materialRef } = await importSyntheticPngOffline(host, 'Persisted Prop Tex');
    const richScene = {
      ...baseV3(d, scope.studioId, [d.newPerson(scope.studioId, 'Model 1', 'person-1', [-0.6, 0, 0.2])]),
      ratio: '3:4',
      target: [0.15, 1.05, -0.2],
      ambient: 0.72,
      light: { position: [2.4, 5.2, 3.1], rotation: [12, -25, 0], aim: 'free', power: 920 },
      backdrop: { ...d.defaultStage().backdrop, color: '#1b2838', show: false, ground: false },
      props: [
        { ...d.newProp(scope.studioId, 'Pinned Prop', 'prop-pinned', 'sphere', [0.4, 0.75, 0.1]), scale: [0.3, 0.3, 0.3], materialRef },
        { ...d.newProp(scope.studioId, 'Plain Cube', 'prop-plain', 'box', [-0.2, 0.4, -0.5]), color: '#445566' },
      ],
    };

    const applied = await studio.apply({
      ...scope,
      requestId: uid('apply-rich'),
      expectedSceneRevision: 0,
      scene: richScene,
    });
    const expectedScene = structuredClone(applied.scene);
    const expectedSceneJson = JSON.stringify(expectedScene);
    const expectedPropsStatus = structuredClone(applied.propsStatus);

    await host.active().save({ operationId: uid('save'), expectedRevision: host.active().graph.revision });
    const backupDir = path.join(dir, 'backup');
    const copyDir = path.join(dir, 'restored');
    await host.repo.backup(backupDir);
    await UnifiedRepository.restore(backupDir, copyDir);
    await host.close();
    closed = true;

    for (const targetRoot of [home, copyDir]) {
      const reopened = new UnifiedService(targetRoot);
      try {
        await reopened.init();
        await reopened.selectProject(pid);
        const st = new StudioService(reopened);
        const read = await st.read({ owner: studioOwner(reopened), studioId: scope.studioId });
        assert.equal(Buffer.compare(Buffer.from(JSON.stringify(read.scene)), Buffer.from(expectedSceneJson)), 0);
        assert.deepEqual(read.scene, expectedScene);
        assert.deepEqual(read.propsStatus, expectedPropsStatus);
        assert.equal(reopened.isDirty(), false);
      } finally {
        await reopened.close();
      }
    }

    // Historical v3 scene with props === undefined stays undefined across C7 save/reopen
    const histRoot = path.join(dir, 'hist-home');
    const histFixture = await setupStudioFixture(histRoot);
    let histHost = histFixture.host;
    let histClosed = false;
    try {
      const histScene = baseV3(d, histFixture.scope.studioId, [d.newPerson(histFixture.scope.studioId, 'Legacy Cast', 'p-hist')]);
      assert.equal(histScene.props, undefined);
      await histFixture.studio.apply({
        ...histFixture.scope,
        requestId: uid('apply-hist'),
        expectedSceneRevision: 0,
        scene: histScene,
      });
      await histHost.active().save({ operationId: uid('save-hist'), expectedRevision: histHost.active().graph.revision });
      await histHost.close();
      histClosed = true;

      const reopenedHist = new UnifiedService(histRoot);
      try {
        await reopenedHist.init();
        await reopenedHist.selectProject(histFixture.pid);
        const st = new StudioService(reopenedHist);
        const readHist = await st.read({ owner: studioOwner(reopenedHist), studioId: histFixture.scope.studioId });
        assert.equal(readHist.scene.props, undefined);
        assert.equal(Object.hasOwn(readHist.scene, 'props'), false);
        assert.deepEqual(readHist.propsStatus, []);
      } finally {
        await reopenedHist.close();
      }
    } finally {
      if (!histClosed) await histHost.close().catch(() => {});
    }
  } finally {
    if (!closed) await host?.close().catch(() => {});
    cleanup();
  }
});

test('Test C: StudioService capacity gate (STUDIO_PROP_LIMIT), scope guard, and publish gate', async () => {
  const { dir, cleanup } = createTempRoot();
  let host;
  try {
    const d = await loadDomain();
    const fixture = await setupStudioFixture(path.join(dir, 'cap'));
    host = fixture.host;
    const { studio, scope } = fixture;

    const eightScene = {
      ...baseV3(d, scope.studioId),
      props: Array.from({ length: 8 }, (_, i) => d.newProp(scope.studioId, `Prop ${i}`, `prop-${i}`)),
    };
    const applied8 = await studio.apply({
      ...scope,
      requestId: uid('apply-8'),
      expectedSceneRevision: 0,
      scene: eightScene,
    });
    assert.equal(applied8.scene.props.length, 8);

    const editRevBefore = host.data.editRevision;
    const nineScene = {
      ...eightScene,
      props: [...eightScene.props, d.newProp(scope.studioId, 'Prop 8', 'prop-8')],
    };
    await assert.rejects(
      () => studio.apply({
        ...scope,
        requestId: uid('apply-9'),
        expectedSceneRevision: applied8.sceneRevision,
        scene: nineScene,
      }),
      { code: 'STUDIO_PROP_LIMIT' }
    );
    assert.equal(host.data.editRevision, editRevBefore);
    assert.equal((await studio.read(scope)).scene.props.length, 8);

    await assert.rejects(
      () => studio.mutate({
        ...scope,
        requestId: uid('mutate-9'),
        expectedSceneRevision: applied8.sceneRevision,
        operations: [{ type: 'prop.create', prop: d.newProp(scope.studioId, 'Prop 8', 'prop-8') }],
      }),
      { code: 'STUDIO_PROP_LIMIT' }
    );
    assert.equal(host.data.editRevision, editRevBefore);

    const foreignPropScene = {
      ...eightScene,
      props: [d.newProp('other-studio', 'Foreign Prop', 'prop-foreign')],
    };
    await assert.rejects(
      () => studio.apply({
        ...scope,
        requestId: uid('apply-foreign-prop'),
        expectedSceneRevision: applied8.sceneRevision,
        scene: foreignPropScene,
      }),
      /SCENE_DRAFT_INVALID/
    );
    const foreignFullScene = {
      ...baseV3(d, 'other-studio'),
      props: [d.newProp('other-studio', 'Foreign Prop', 'prop-foreign')],
    };
    await assert.rejects(
      () => studio.apply({
        ...scope,
        requestId: uid('apply-foreign-scope'),
        expectedSceneRevision: applied8.sceneRevision,
        scene: foreignFullScene,
      }),
      { code: 'STUDIO_SCOPE' }
    );
    assert.equal(host.data.editRevision, editRevBefore);

    // Historical over-limit 9-prop scene stays readable, but publish (legacy & native) rejects with STUDIO_PROP_LIMIT
    host.data.business.workspace.canvasStudios[scope.owner.projectId][scope.studioId] = {
      version: 1,
      revision: 1,
      scene: structuredClone(nineScene),
    };
    assert.equal((await studio.read(scope)).scene.props.length, 9);
    for (const canonicalImportPlacesNode of [false, true]) {
      let calls = 0;
      const st = new StudioService(host, {
        assets: {
          canonicalImportPlacesNode,
          read: () => ({ revision: 0 }),
          lookupStudioPublication: () => ({ status: 'not-found' }),
          publishStudioPng: async () => { calls++; throw Error('must not dispatch'); },
          place: async () => { calls++; throw Error('must not place'); },
        },
      });
      await assert.rejects(
        () => st.publish({
          ...scope,
          requestId: uid('pub-9'),
          expectedSceneRevision: 1,
          expectedGraphRevision: 0,
          name: 'over-prop-limit',
          usage: 'studio',
          pngBytes: new Uint8Array(24),
        }),
        { code: 'STUDIO_PROP_LIMIT' }
      );
      assert.equal(calls, 0);
    }

    host.data.business.workspace.canvasStudios[scope.owner.projectId][scope.studioId] = {
      version: 1,
      revision: 1,
      scene: structuredClone(foreignFullScene),
    };
    await assert.rejects(() => studio.read(scope), { code: 'STUDIO_SCOPE' });
  } finally {
    await host?.close().catch(() => {});
    cleanup();
  }
});
