'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

async function loadModules() {
  const [THREE, engineMod, spatialMod, stateMod, mannequinMod, poseMod] = await Promise.all([
    import('three'),
    import('../studio-domain/engine.mjs'),
    import('../studio-domain/spatial-state.mjs'),
    import('../studio-domain/state.mjs'),
    import('../studio-domain/mannequin.mjs'),
    import('../studio-domain/pose-state.mjs'),
  ]);
  return { THREE, ...engineMod, ...spatialMod, ...stateMod, ...mannequinMod, ...poseMod };
}

function makeV3Config(mods, props = []) {
  const base = {
    ...mods.defaultStage(),
    subject: { kind: 'builtin', id: 'person' },
  };
  const v3 = mods.enablePeople(base, 'scene-1', 'person-1');
  v3.props = props;
  return v3;
}

function createHarness(mods) {
  const { THREE, StageEngine, createMannequin } = mods;
  const engine = Object.create(StageEngine.prototype);
  const events = [];
  let invalidateCount = 0;

  engine.scene = new THREE.Scene();
  engine.stageV3Root = new THREE.Group();
  engine.peopleRoot = new THREE.Group();
  engine.propsRoot = new THREE.Group();
  engine.stageV3Root.add(engine.peopleRoot, engine.propsRoot);
  engine.subjectRoot = new THREE.Group();
  engine.scene.add(engine.subjectRoot, engine.stageV3Root);

  engine.peopleRigs = new Map();
  engine.propMeshes = new Map();
  engine.personId = 'person-1';
  engine.propId = null;
  engine.selected = 'camera';
  engine.mode = 'translate';
  engine.poseEditing = false;
  engine.joint = 'leftShoulder';
  engine.editingLocked = false;
  engine.disposed = false;
  engine.lost = false;
  engine.modelContentId = null;
  engine.modelBuiltin = 'person';
  engine.modelEpoch = 1;
  engine.configurationEpoch = 0;
  engine.modelPending = false;
  engine.renders = 0;
  engine.frame = 0;
  engine.lastRenderMs = 0;
  engine.lastUpdateMs = 0;
  engine.lastSpatialReport = '';

  engine.editor = new THREE.PerspectiveCamera(45, 800 / 600, 0.05, 100000);
  engine.editor.position.set(0, 2, 8);
  engine.editor.lookAt(0, 1, 0);
  engine.editor.updateMatrixWorld(true);

  engine.camera = new THREE.PerspectiveCamera(45, 1, 0.02, 1000);
  engine.camera.rotation.order = 'YXZ';
  engine.camera.position.set(4, 2.8, 5);
  engine.camera.lookAt(0, 1, 0);

  engine.light = new THREE.SpotLight(0xffffff, 240, 0, Math.PI / 5, 0.42, 2);
  engine.light.rotation.order = 'YXZ';
  engine.light.position.set(3, 4.5, 4);
  engine.light.lookAt(0, 1, 0);
  engine.ambient = new THREE.AmbientLight(0xffffff, 0.35);

  engine.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial());
  engine.frustum = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(72), 3)),
    new THREE.LineBasicMaterial()
  );
  engine.direction = new THREE.ArrowHelper(new THREE.Vector3(0, -1, 0), new THREE.Vector3(), 2, 0xffd38a);
  engine.helper = new THREE.Group();
  engine.controls = { enabled: true };
  engine.subject = new THREE.Group();

  const transformCalls = [];
  engine.transform = {
    enabled: true,
    object: null,
    axis: null,
    dragging: false,
    mode: 'translate',
    space: 'world',
    showX: true,
    showY: true,
    showZ: true,
    showE: true,
    showXYZE: true,
    attach(obj) {
      this.object = obj;
      transformCalls.push(['attach', obj]);
      events.push('transform.attach');
    },
    detach() {
      this.object = null;
      transformCalls.push(['detach']);
      events.push('transform.detach');
    },
    setMode(m) {
      this.mode = m;
      transformCalls.push(['setMode', m]);
    },
    setSpace(s) {
      this.space = s;
      transformCalls.push(['setSpace', s]);
    },
    reset() {
      transformCalls.push(['reset']);
    },
  };

  engine.host = { dataset: {} };
  engine.left = {
    clientWidth: 800,
    clientHeight: 600,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  };
  engine.right = {
    clientWidth: 800,
    clientHeight: 600,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  };

  const makeMockRenderer = () => ({
    domElement: { width: 800, height: 600 },
    getPixelRatio: () => 1,
    setSize(w, h) {
      this.domElement.width = w;
      this.domElement.height = h;
    },
    setScissorTest() {},
    setViewport() {},
    setClearColor() {},
    clear() {},
    render() {},
    getCurrentViewport: v => v.set(0, 0, 800, 600),
    getViewport: v => v.set(0, 0, 800, 600),
    info: { memory: { geometries: 0, textures: 0 }, render: { calls: 0, triangles: 0 } },
  });
  engine.renderers = [makeMockRenderer(), makeMockRenderer()];
  engine.shooting = { render() {}, diagnostics: () => ({ state: 'off', reason: '' }) };

  engine.onMove = () => {};
  engine.onFatal = () => {};
  engine.invalidate = () => {
    invalidateCount++;
  };

  // Seed one mannequin rig into peopleRigs if caller wants v3 person match
  const seedPersonRig = (id = 'person-1') => {
    const rig = createMannequin();
    const root = new THREE.Group();
    const wrapper = new THREE.Group();
    root.userData.personId = id;
    wrapper.add(rig.object);
    root.add(wrapper);
    engine.peopleRoot.add(root);
    engine.peopleRigs.set(id, { root, wrapper, rig });
    return { root, wrapper, rig };
  };

  return {
    engine,
    events,
    transformCalls,
    getInvalidateCount: () => invalidateCount,
    seedPersonRig,
  };
}

test('createPropGeometry returns unit-size center-origin geometries for box, cylinder, and sphere', async () => {
  const { THREE, createPropGeometry } = await loadModules();
  assert.equal(typeof createPropGeometry, 'function');

  for (const shape of ['box', 'cylinder', 'sphere']) {
    const geom = createPropGeometry(shape);
    assert.ok(geom instanceof THREE.BufferGeometry, `${shape} should be BufferGeometry`);
    geom.computeBoundingBox();
    const box = geom.boundingBox;
    assert.ok(box, `${shape} should have boundingBox`);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());

    assert.ok(Math.abs(center.x) < 1e-4, `${shape} center.x expected ~0, got ${center.x}`);
    assert.ok(Math.abs(center.y) < 1e-4, `${shape} center.y expected ~0, got ${center.y}`);
    assert.ok(Math.abs(center.z) < 1e-4, `${shape} center.z expected ~0, got ${center.z}`);

    assert.ok(Math.abs(size.x - 1) < 1e-4, `${shape} size.x expected ~1, got ${size.x}`);
    assert.ok(Math.abs(size.y - 1) < 1e-4, `${shape} size.y expected ~1, got ${size.y}`);
    assert.ok(Math.abs(size.z - 1) < 1e-4, `${shape} size.z expected ~1, got ${size.z}`);

    assert.doesNotThrow(() => geom.dispose());
  }
});

test('updateProps creates meshes, syncs transforms/colors, disposes on shape change or removal, and detaches transform', async () => {
  const mods = await loadModules();
  const { THREE, newProp } = mods;
  const { engine, events } = createHarness(mods);

  const pBox = {
    ...newProp('scene-1', 'Crate', 'prop-box', 'box', [1.5, 0.5, -2]),
    rotation: [15, 45, -10],
    scale: [0.5, 1.2, 0.8],
    color: '#e5a93c',
  };
  const pCyl = {
    ...newProp('scene-1', 'Pillar', 'prop-cyl', 'cylinder', [-1, 1, 0]),
    rotation: [0, 30, 0],
    scale: [0.4, 2, 0.4],
    color: '#4a90e2',
  };
  const pSph = {
    ...newProp('scene-1', 'Orb', 'prop-sph', 'sphere', [0, 2, 1]),
    rotation: [10, 20, 30],
    scale: [0.75, 0.75, 0.75],
    color: '#7ed321',
  };

  const config = makeV3Config(mods, [pBox, pCyl, pSph]);
  engine.config = config;
  engine.updateProps(config);

  assert.equal(engine.propMeshes.size, 3);
  assert.equal(engine.propsRoot.children.length, 3);

  for (const prop of [pBox, pCyl, pSph]) {
    const entry = engine.propMeshes.get(prop.id);
    assert.ok(entry, `entry should exist for ${prop.id}`);
    assert.ok(entry.root instanceof THREE.Group);
    assert.equal(entry.root.userData.propId, prop.id);
    assert.equal(entry.shape, prop.shape);
    assert.ok(entry.mesh instanceof THREE.Mesh);
    assert.equal(entry.mesh.parent, entry.root);
    assert.equal(entry.root.parent, engine.propsRoot);
    assert.equal(entry.mesh.castShadow, true);
    assert.equal(entry.mesh.receiveShadow, true);
    assert.ok(entry.mesh.material instanceof THREE.MeshStandardMaterial);
    assert.equal(entry.mesh.material.roughness, 0.45);
    assert.equal(entry.mesh.material.metalness, 0.1);

    const expectedColor = new THREE.Color(prop.color);
    assert.ok(Math.abs(entry.mesh.material.color.r - expectedColor.r) < 1e-5);
    assert.ok(Math.abs(entry.mesh.material.color.g - expectedColor.g) < 1e-5);
    assert.ok(Math.abs(entry.mesh.material.color.b - expectedColor.b) < 1e-5);

    assert.deepEqual(entry.root.position.toArray(), prop.position);
    assert.equal(entry.root.rotation.order, 'YXZ');
    const deg2rad = d => (d * Math.PI) / 180;
    assert.ok(Math.abs(entry.root.rotation.x - deg2rad(prop.rotation[0])) < 1e-6);
    assert.ok(Math.abs(entry.root.rotation.y - deg2rad(prop.rotation[1])) < 1e-6);
    assert.ok(Math.abs(entry.root.rotation.z - deg2rad(prop.rotation[2])) < 1e-6);
    assert.deepEqual(entry.root.scale.toArray(), prop.scale);
  }

  // Spy on box geometry & material dispose and attach transform to box root
  const boxEntry = engine.propMeshes.get('prop-box');
  let geomDisposed = 0;
  let matDisposed = 0;
  const origGeomDispose = boxEntry.mesh.geometry.dispose.bind(boxEntry.mesh.geometry);
  const origMatDispose = boxEntry.mesh.material.dispose.bind(boxEntry.mesh.material);
  boxEntry.mesh.geometry.dispose = () => {
    geomDisposed++;
    events.push('geometry.dispose');
    origGeomDispose();
  };
  boxEntry.mesh.material.dispose = () => {
    matDisposed++;
    events.push('material.dispose');
    origMatDispose();
  };
  engine.propId = 'prop-box';
  engine.transform.attach(boxEntry.root);
  events.length = 0;

  // Shape change on prop-box -> must detach transform FIRST, remove old, dispose geometry & material, create new sphere
  const updatedConfig = makeV3Config(mods, [
    { ...pBox, shape: 'sphere', color: '#ff0000' },
    pCyl,
    pSph,
  ]);
  engine.config = updatedConfig;
  engine.updateProps(updatedConfig);

  assert.equal(geomDisposed, 1, 'old geometry must be disposed on shape change');
  assert.equal(matDisposed, 1, 'old material must be disposed on shape change');
  assert.equal(engine.transform.object, null, 'transform must be detached when replaced root was attached');
  assert.equal(events[0], 'transform.detach', 'transform.detach must happen before disposal');
  assert.equal(engine.propId, 'prop-box', 'selected propId persists across shape change');
  const replacedEntry = engine.propMeshes.get('prop-box');
  assert.equal(replacedEntry.shape, 'sphere');
  assert.notEqual(replacedEntry.root, boxEntry.root);
  assert.equal(engine.propsRoot.children.length, 3);

  // Spy on replaced entry & remove prop-box completely
  let removedGeomDisposed = 0;
  let removedMatDisposed = 0;
  const origRemovedGeomDispose = replacedEntry.mesh.geometry.dispose.bind(replacedEntry.mesh.geometry);
  const origRemovedMatDispose = replacedEntry.mesh.material.dispose.bind(replacedEntry.mesh.material);
  replacedEntry.mesh.geometry.dispose = () => {
    removedGeomDisposed++;
    events.push('removed.geometry.dispose');
    origRemovedGeomDispose();
  };
  replacedEntry.mesh.material.dispose = () => {
    removedMatDisposed++;
    events.push('removed.material.dispose');
    origRemovedMatDispose();
  };
  engine.transform.attach(replacedEntry.root);
  events.length = 0;

  const afterRemoveConfig = makeV3Config(mods, [pCyl, pSph]);
  engine.config = afterRemoveConfig;
  engine.updateProps(afterRemoveConfig);

  assert.equal(removedGeomDisposed, 1, 'geometry must be disposed on prop removal');
  assert.equal(removedMatDisposed, 1, 'material must be disposed on prop removal');
  assert.equal(engine.transform.object, null, 'transform must be detached on prop removal');
  assert.equal(events[0], 'transform.detach');
  assert.equal(engine.propMeshes.size, 2);
  assert.equal(engine.propsRoot.children.length, 2);
  assert.equal(engine.propId, null, 'propId must clear when selected prop is removed');

  // Non-v3 config treats props as [] and clears remaining props
  const v2Config = mods.defaultStage();
  engine.config = v2Config;
  engine.updateProps(v2Config);
  assert.equal(engine.propMeshes.size, 0);
  assert.equal(engine.propsRoot.children.length, 0);
});

test('identityMatches checks v3 people and prop ids/shapes, and contentRoot switches between stageV3Root and subjectRoot', async () => {
  const mods = await loadModules();
  const { newProp } = mods;
  const { engine, seedPersonRig } = createHarness(mods);
  seedPersonRig('person-1');

  const p1 = newProp('scene-1', 'Box', 'prop-1', 'box', [1, 0.5, 0]);
  const v3 = makeV3Config(mods, [p1]);
  engine.config = v3;
  engine.updateProps(v3);

  assert.equal(engine.identityMatches(v3), true);

  // Count mismatch
  const v3Extra = makeV3Config(mods, [p1, newProp('scene-1', 'Sph', 'prop-2', 'sphere', [-1, 0.5, 0])]);
  assert.equal(engine.identityMatches(v3Extra), false);

  const v3Empty = makeV3Config(mods, []);
  assert.equal(engine.identityMatches(v3Empty), false);

  // Shape mismatch on same id
  const v3WrongShape = makeV3Config(mods, [{ ...p1, shape: 'cylinder' }]);
  assert.equal(engine.identityMatches(v3WrongShape), false);

  // contentRoot for v3 returns stageV3Root containing both peopleRoot and propsRoot
  const v3Root = engine.contentRoot();
  assert.equal(v3Root, engine.stageV3Root);
  assert.ok(v3Root.children.includes(engine.peopleRoot));
  assert.ok(v3Root.children.includes(engine.propsRoot));

  // contentRoot for v2 returns subjectRoot
  engine.config = mods.defaultStage();
  assert.equal(engine.contentRoot(), engine.subjectRoot);
});

test('propForObject walks parent chain up to propsRoot and returns null outside propsRoot', async () => {
  const mods = await loadModules();
  const { THREE, newProp } = mods;
  const { engine, seedPersonRig } = createHarness(mods);
  const person = seedPersonRig('person-1');

  const p1 = newProp('scene-1', 'Crate', 'prop-1', 'box', [0, 0.5, 0]);
  const v3 = makeV3Config(mods, [p1]);
  engine.config = v3;
  engine.updateProps(v3);

  const entry = engine.propMeshes.get('prop-1');
  assert.equal(engine.propForObject(entry.mesh), 'prop-1');
  assert.equal(engine.propForObject(entry.root), 'prop-1');
  assert.equal(engine.propForObject(engine.propsRoot), null);
  assert.equal(engine.propForObject(person.root), null);
  assert.equal(engine.propForObject(new THREE.Mesh()), null);
});

test('attachControls hides joint markers when selected is prop, uses local space for prop scale, and clamps scale to translate for non-props', async () => {
  const mods = await loadModules();
  const { newProp, jointIds } = mods;
  const { engine, seedPersonRig } = createHarness(mods);
  const { rig } = seedPersonRig('person-1');

  const p1 = newProp('scene-1', 'Crate', 'prop-1', 'box', [2, 0.5, 0]);
  const v3 = makeV3Config(mods, [p1]);
  engine.config = v3;
  engine.updateProps(v3);

  // First confirm poseEditing on subject shows joint markers
  engine.selected = 'subject';
  engine.personId = 'person-1';
  engine.poseEditing = true;
  engine.mode = 'rotate';
  engine.attachControls();
  assert.equal(rig.markers[jointIds[0]].visible, true, 'joint markers should be visible when subject poseEditing is active');

  // Now switch selected to 'prop' while poseEditing is still true, and mode === 'scale'
  engine.selected = 'prop';
  engine.propId = 'prop-1';
  engine.mode = 'scale';
  engine.attachControls();

  for (const id of jointIds) {
    assert.equal(rig.markers[id].visible, false, `joint marker ${id} must be hidden when selected === 'prop'`);
  }
  assert.equal(engine.transform.object, engine.propMeshes.get('prop-1').root);
  assert.equal(engine.transform.mode, 'scale');
  assert.equal(engine.transform.space, 'local', 'prop scale mode must use local space');

  // Pre-flight Ruling: scale mode on non-prop (subject without poseEditing, camera free, light free) clamps to translate
  engine.poseEditing = false;
  engine.selected = 'subject';
  engine.mode = 'scale';
  engine.attachControls();
  assert.equal(engine.transform.mode, 'translate', 'subject in scale mode must clamp to translate');
  assert.equal(engine.transform.space, 'world');

  engine.config.camera.aim = 'free';
  engine.selected = 'camera';
  engine.mode = 'scale';
  engine.attachControls();
  assert.equal(engine.transform.mode, 'translate', 'camera in scale mode must clamp to translate');

  engine.config.light.aim = 'free';
  engine.selected = 'light';
  engine.mode = 'scale';
  engine.attachControls();
  assert.equal(engine.transform.mode, 'translate', 'light in scale mode must clamp to translate');
});

test('objectChanged clamps prop scale to [0.01, 20] (with 0.25 non-finite fallback) on root.scale and propMove callback', async () => {
  const mods = await loadModules();
  const { newProp } = mods;
  const { engine, getInvalidateCount } = createHarness(mods);

  const p1 = newProp('scene-1', 'Crate', 'prop-1', 'box', [1, 2, 3]);
  const v3 = makeV3Config(mods, [p1]);
  engine.config = v3;
  engine.updateProps(v3);

  const moves = [];
  let onMoveCalls = 0;
  engine.onMove = () => {
    onMoveCalls++;
  };
  engine.setPropsInteraction(
    'prop-1',
    (id, position, rotation, scale) => moves.push({ id, position, rotation, scale }),
    () => {}
  );
  engine.selected = 'prop';
  engine.mode = 'scale';
  engine.attachControls();

  const item = engine.propMeshes.get('prop-1');
  item.root.position.set(1.25, 0.75, -2.5);
  item.root.rotation.set((15 * Math.PI) / 180, (45 * Math.PI) / 180, (-30 * Math.PI) / 180, 'YXZ');

  // Case 1: negative, zero, over-20
  item.root.scale.set(-2, 0, 25);
  const beforeInv = getInvalidateCount();
  engine.objectChanged();

  assert.equal(onMoveCalls, 0, 'prop change must not trigger legacy onMove');
  assert.equal(getInvalidateCount(), beforeInv + 1);
  assert.deepEqual(item.root.scale.toArray(), [0.01, 0.01, 20]);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].id, 'prop-1');
  assert.deepEqual(moves[0].position, [1.25, 0.75, -2.5]);
  assert.ok(Math.abs(moves[0].rotation[0] - 15) < 1e-4);
  assert.ok(Math.abs(moves[0].rotation[1] - 45) < 1e-4);
  assert.ok(Math.abs(moves[0].rotation[2] - -30) < 1e-4);
  assert.deepEqual(moves[0].scale, [0.01, 0.01, 20]);

  // Case 2: non-finite fallback to 0.25 and valid in-range scale preserved
  item.root.scale.set(Number.NaN, Number.POSITIVE_INFINITY, 3.5);
  engine.objectChanged();
  assert.deepEqual(item.root.scale.toArray(), [0.25, 0.25, 3.5]);
  assert.deepEqual(moves[1].scale, [0.25, 0.25, 3.5]);
});

test('pickJoint raycasts stageV3Root and routes hits to propSelect or personSelect, and render/diagnostics reflect propCount', async () => {
  const mods = await loadModules();
  const { newProp } = mods;
  const { engine, seedPersonRig } = createHarness(mods);
  seedPersonRig('person-1');

  // Place a prop right in front of the editor camera (editor at [0, 2, 8] looking at [0, 1, 0])
  const p1 = {
    ...newProp('scene-1', 'CenterBox', 'prop-center', 'box', [0, 1.5, 4]),
    scale: [1, 1, 1],
  };
  const v3 = makeV3Config(mods, [p1]);
  engine.config = v3;
  engine.updatePeople(v3);
  engine.updateProps(v3);

  const selectedProps = [];
  const selectedPeople = [];
  engine.setPeopleInteraction('person-1', () => {}, id => selectedPeople.push(id));
  engine.setPropsInteraction(null, () => {}, id => selectedProps.push(id));

  engine.scene.updateMatrixWorld(true);
  engine.editor.updateMatrixWorld(true);

  // Project the prop center to client coordinates
  const projected = engine.propMeshes.get('prop-center').root.position.clone().project(engine.editor);
  const clientX = ((projected.x + 1) / 2) * 800;
  const clientY = ((1 - projected.y) / 2) * 600;

  engine.pickJoint({ button: 0, clientX, clientY, preventDefault() {}, stopImmediatePropagation() {} });
  assert.deepEqual(selectedProps, ['prop-center']);
  assert.deepEqual(selectedPeople, []);

  // Verify render() sets stageV3Root.visible and updateDiagnostics() includes propCount
  engine.render();
  assert.equal(engine.stageV3Root.visible, true);
  const metrics = JSON.parse(engine.host.dataset.metrics);
  assert.equal(metrics.propCount, 1);

  // Clicking the person mesh routes to personSelect when poseEditing is false
  const p2 = {
    ...newProp('scene-1', 'SideBox', 'prop-side', 'box', [4, 1.5, 0]),
    scale: [0.5, 0.5, 0.5],
  };
  const v3Side = makeV3Config(mods, [p2]);
  v3Side.people.persons[0].root.position = [0, 0, 0];
  engine.update(v3Side, 'prop', 'scale');
  assert.equal(engine.propMeshes.size, 1);
  engine.scene.updateMatrixWorld(true);
  engine.editor.updateMatrixWorld(true);

  const personTarget = new mods.THREE.Vector3(0, 1.15, 0).project(engine.editor);
  const px = ((personTarget.x + 1) / 2) * 800;
  const py = ((1 - personTarget.y) / 2) * 600;
  engine.pickJoint({ button: 0, clientX: px, clientY: py, preventDefault() {}, stopImmediatePropagation() {} });
  assert.deepEqual(selectedPeople, ['person-1']);

  // While poseEditing is true on person-1, clicking person-1 does NOT re-trigger personSelect
  engine.selected = 'subject';
  engine.poseEditing = true;
  engine.personId = 'person-1';
  engine.pickJoint({ button: 0, clientX: px, clientY: py, preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(selectedPeople.length, 1);

  // contentBounds() in v3 spans both person and distant prop
  const bounds = engine.contentBounds();
  assert.ok(bounds.max.x >= 4.2, `expected bounds.max.x >= 4.2 to include side prop, got ${bounds.max.x}`);

  // render() hides stageV3Root if config.props diverges from propMeshes (identityMatches === false)
  engine.config = makeV3Config(mods, [p2, newProp('scene-1', 'Extra', 'prop-extra', 'sphere', [-3, 1, 0])]);
  engine.render();
  assert.equal(engine.stageV3Root.visible, false);

  // update() attaches transform in scale+local mode when selected === 'prop'
  engine.poseEditing = false;
  engine.setPropsInteraction('prop-side', () => {}, () => {});
  engine.update(v3Side, 'prop', 'scale');
  assert.equal(engine.transform.object, engine.propMeshes.get('prop-side').root);
  assert.equal(engine.transform.mode, 'scale');
  assert.equal(engine.transform.space, 'local');

  // setPropsInteraction(null, ...) detaches transform when selected === 'prop'
  engine.setPropsInteraction(null, () => {}, () => {});
  assert.equal(engine.transform.object, null);
});

test('pickJoint prioritizes visible active joint marker over overlapping prop during poseEditing while preserving prop clicks outside 13px radius', async () => {
  const mods = await loadModules();
  const { THREE, newProp } = mods;
  const { engine, seedPersonRig } = createHarness(mods);
  const { rig } = seedPersonRig('person-1');

  const baseConfig = makeV3Config(mods, []);
  engine.config = baseConfig;
  engine.updatePeople(baseConfig);
  engine.scene.updateMatrixWorld(true);
  engine.editor.updateMatrixWorld(true);

  const wristWorld = rig.joints.rightWrist.getWorldPosition(new THREE.Vector3());
  const camDir = wristWorld.clone().sub(engine.editor.position).normalize();
  // Place a wide held prop directly overlapping the camera ray through rightWrist (extending left/outside 13px radius)
  const propCenter = wristWorld.clone().addScaledVector(camDir, -0.25).add(new THREE.Vector3(-0.25, 0, 0));
  const heldProp = {
    ...newProp('scene-1', 'Perfume Bottle', 'prop-perfume', 'box', propCenter.toArray()),
    scale: [0.8, 0.8, 0.2],
  };

  const config = makeV3Config(mods, [heldProp]);
  const selectedProps = [];
  const selectedJoints = [];
  engine.onJointSelect = joint => {
    selectedJoints.push(joint);
  };
  engine.setPeopleInteraction('person-1', () => {}, () => {});
  engine.setPropsInteraction(null, () => {}, id => selectedProps.push(id));
  engine.update(config, 'subject', 'rotate');
  engine.poseEditing = true;
  engine.joint = 'leftShoulder';
  engine.attachControls();
  assert.equal(rig.markers.rightWrist.visible, true);

  engine.scene.updateMatrixWorld(true);
  engine.editor.updateMatrixWorld(true);

  const wristProjected = rig.joints.rightWrist.getWorldPosition(new THREE.Vector3()).project(engine.editor);
  const wx = ((wristProjected.x + 1) / 2) * 800;
  const wy = ((1 - wristProjected.y) / 2) * 600;

  // Confirm test geometry precondition: raycast at exact wrist marker screen coords hits prop-perfume first
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((wx / 800) * 2 - 1, -(wy / 600) * 2 + 1), engine.editor);
  const preHit = ray.intersectObject(engine.stageV3Root, true)[0];
  assert.equal(engine.propForObject(preHit?.object), 'prop-perfume', 'test geometry precondition: prop overlaps ray at wrist marker');

  // 1. Clicking at rightWrist marker screen coords selects 'rightWrist' and does NOT select the prop behind the marker
  engine.pickJoint({ button: 0, clientX: wx, clientY: wy, preventDefault() {}, stopImmediatePropagation() {} });
  assert.deepEqual(selectedJoints, ['rightWrist']);
  assert.deepEqual(selectedProps, []);
  assert.equal(engine.joint, 'rightWrist');

  // 2. Clicking on the prop outside the 13px marker radius selects the prop and does NOT trigger onJointSelect
  const outsideX = wx - 28;
  const outsideY = wy;
  const rayOutside = new THREE.Raycaster();
  rayOutside.setFromCamera(new THREE.Vector2((outsideX / 800) * 2 - 1, -(outsideY / 600) * 2 + 1), engine.editor);
  const outsideHit = rayOutside.intersectObject(engine.stageV3Root, true)[0];
  assert.equal(engine.propForObject(outsideHit?.object), 'prop-perfume', 'test geometry precondition: outside click still hits prop');

  engine.pickJoint({ button: 0, clientX: outsideX, clientY: outsideY, preventDefault() {}, stopImmediatePropagation() {} });
  assert.deepEqual(selectedProps, ['prop-perfume']);
  assert.deepEqual(selectedJoints, ['rightWrist']);
});
