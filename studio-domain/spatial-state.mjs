import { defaultPose, poseIssues, rootOf, poseOf } from './pose-state.mjs';
export const builtinPersonSource = Object.freeze({ kind: 'builtin', id: 'person', version: 1, sha256: 'c1e8d0a5072adeb3f70dbcdac3ef37e5665ae1856394cab2f1bf855dd4922a81' });
export const spatialContract = { id: 'studio-spatial/1', units: 'scene-units', axes: 'right-handed:X-right/Y-up/Z-basis', rootEuler: 'YXZ-degrees', jointEuler: 'XYZ-degrees', propEuler: 'YXZ-degrees', propOrigin: 'center', propUnitSize: 1, propScaleRange: [0.01, 20], propShapes: ['box', 'cylinder', 'sphere'], maximumPersons: 4, maximumProps: 8, capacity: 'owner-max4; historical scenes remain readable without truncation', jsonBytes: 2 * 1024 * 1024 };
export function assertPersonCapacity(scene) { if (scene?.version === 3 && (scene.people?.persons.length ?? 0) > spatialContract.maximumPersons)
    throw Object.assign(Error('每個攝影棚場景最多4人；原始資料保留，請在本地草稿減至4人後再套用。'), { code: 'STUDIO_PERSON_LIMIT' }); }
export function assertPropCapacity(scene) { if (scene?.version === 3 && Array.isArray(scene.props) && scene.props.length > spatialContract.maximumProps)
    throw Object.assign(Error('每個攝影棚場景最多8個道具；原始資料保留，請在本地草稿減至8個後再套用。'), { code: 'STUDIO_PROP_LIMIT' }); }
const identifier = (v) => typeof v === 'string' && /^[-a-zA-Z0-9]{1,90}$/.test(v);
const exact = (v, allowed) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every(k => allowed.includes(k));
const text = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 160;
const hexColor = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
const vec3 = (v, min = -100000, max = 100000) => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max);
const validMaterialRef = (m) => m === null || (exact(m, ['assetNodeId', 'mediaVersionId', 'sha256']) && identifier(m.assetNodeId) && identifier(m.mediaVersionId) && typeof m.sha256 === 'string' && /^[a-f0-9]{64}$/.test(m.sha256));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const validRatios = ['1:1', '4:3', '3:4', '16:9', '9:16'];
const validAims = ['target', 'free'];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export function spatialIssues(scene) {
    const cast = scene.people, issues = [];
    if (scene.version !== 3) {
        if (cast !== undefined)
            issues.push('舊場景不可暗帶多人偶資料；請明確轉換版本。');
        if (scene.props !== undefined)
            issues.push('舊場景不可暗帶道具資料；請明確轉換版本。');
        return issues;
    }
    if (!exact(cast, ['version', 'sceneId', 'persons']) || cast?.version !== 1 || !identifier(cast.sceneId) || !Array.isArray(cast.persons))
        return ['多人偶場景版本或身份無效。'];
    if (new TextEncoder().encode(JSON.stringify({ people: scene.people, props: scene.props })).length > spatialContract.jsonBytes)
        issues.push('場景 JSON 超過既有2MiB邊界，未截斷人物或道具。');
    const ids = new Set();
    for (const p of cast.persons) {
        if (!exact(p, ['id', 'sceneId', 'name', 'identity', 'root', 'pose', 'source', 'materialRef', 'color']) || !identifier(p.id) || p.sceneId !== cast.sceneId || ids.has(p.id) || !text(p.name) || !text(p.identity) || !hexColor(p.color)) {
            issues.push('人物身份／場景／名稱／顏色無效或 ID 重複。');
            continue;
        }
        ids.add(p.id);
        if (!exact(p.root, ['position', 'rotation']) || !exact(p.pose, ['version', 'joints']) || poseIssues(p.pose, p.root).length)
            issues.push('人物世界坐標／朝向／靜態姿勢無效，未自動截斷。');
        if (!exact(p.source, ['kind', 'id', 'version', 'sha256']) || !(p.source?.kind === builtinPersonSource.kind && p.source.id === builtinPersonSource.id && p.source.version === builtinPersonSource.version && p.source.sha256 === builtinPersonSource.sha256))
            issues.push('人偶來源版本或摘要不支援，原資料保留。');
        if (!validMaterialRef(p.materialRef))
            issues.push('人物素材引用需固定節點、版本及摘要。');
    }
    if (scene.props !== undefined) {
        if (!Array.isArray(scene.props))
            issues.push('道具列表格式無效。');
        else {
            const propIds = new Set(), [scaleMin, scaleMax] = spatialContract.propScaleRange;
            for (const p of scene.props) {
                if (!exact(p, ['id', 'sceneId', 'name', 'shape', 'position', 'rotation', 'scale', 'color', 'materialRef']) || !identifier(p.id) || p.sceneId !== cast.sceneId || propIds.has(p.id) || !text(p.name) || !hexColor(p.color)) {
                    if (p && typeof p === 'object' && !Array.isArray(p) && identifier(p.id))
                        propIds.add(p.id);
                    issues.push('道具身份／場景／名稱／顏色無效或 ID 重複。');
                    continue;
                }
                propIds.add(p.id);
                if (!spatialContract.propShapes.includes(p.shape))
                    issues.push('道具幾何形狀不支援。');
                if (!vec3(p.position) || !vec3(p.rotation))
                    issues.push('道具世界坐標或朝向無效，未自動截斷。');
                if (!vec3(p.scale, scaleMin, scaleMax))
                    issues.push('道具縮放需在 0.01–20 之間。');
                if (!validMaterialRef(p.materialRef))
                    issues.push('道具素材引用需固定節點、版本及摘要。');
            }
        }
    }
    return issues;
}
export function newPerson(sceneId, name, id, position = [0, 0, 0]) { return { id, sceneId, name, identity: name, root: { position: [...position], rotation: [0, 0, 0] }, pose: defaultPose(), source: { ...builtinPersonSource }, materialRef: null, color: '#cf705c' }; }
export function newProp(sceneId, name, id, shape = 'box', position = [0, 0.5, 0]) { return { id, sceneId, name, shape, position: [...position], rotation: [0, 0, 0], scale: [0.25, 0.25, 0.25], color: '#e5a93c', materialRef: null }; }
export function enablePeople(scene, sceneId, legacyPersonId) {
    if (scene.version === 3) {
        if (scene.people?.sceneId !== sceneId)
            throw Error('STUDIO_SCENE_SCOPE');
        return structuredClone(scene);
    }
    if (scene.subject.kind !== 'builtin' || scene.subject.id !== 'person')
        throw Error('STUDIO_PEOPLE_REQUIRES_EXPLICIT_PERSON_SCENE');
    const persons = legacyPersonId ? [{ ...newPerson(sceneId, '人物01', legacyPersonId), root: rootOf(scene), pose: poseOf(scene) }] : [];
    return { ...structuredClone(scene), version: 3, people: { version: 1, sceneId, persons } };
}
export function personCanonical(scene) { return JSON.stringify((scene.people?.persons ?? []).map(p => structuredClone(p)).sort((a, b) => a.id.localeCompare(b.id))); }
function sceneInvariants(s) {
    const issues = [];
    if (!validRatios.includes(s.ratio))
        issues.push('請選擇受支援的畫幅比例。');
    if (!s.backdrop || typeof s.backdrop !== 'object' || !hexColor(s.backdrop.color) || typeof s.backdrop.show !== 'boolean' || typeof s.backdrop.ground !== 'boolean')
        issues.push('背景顏色或顯示設定無效。');
    if (!s.light || typeof s.light !== 'object' || typeof s.light.power !== 'number' || !Number.isFinite(s.light.power) || s.light.power < 0 || s.light.power > 2000 || typeof s.ambient !== 'number' || !Number.isFinite(s.ambient) || s.ambient < 0 || s.ambient > 2)
        issues.push('主燈強度需在 0–2000，環境光需在 0–2。');
    if (!s.camera || typeof s.camera !== 'object' || (s.camera.focalLengthMm !== undefined && (typeof s.camera.focalLengthMm !== 'number' || !Number.isFinite(s.camera.focalLengthMm) || s.camera.focalLengthMm < 18 || s.camera.focalLengthMm > 135)))
        issues.push('焦距需為 18–135mm 的有限數值。');
    if (!validAims.includes(s.camera?.aim) || !validAims.includes(s.light?.aim))
        issues.push('攝影機或主燈朝向模式無效。');
    if (![s.camera?.position, s.camera?.rotation, s.light?.position, s.light?.rotation, s.target].every(v => vec3(v)))
        issues.push('坐標或角度需為有限數值，絕對值不超過 100000。');
    else {
        if (!(dist(s.camera.position, s.target) >= 0.05))
            issues.push('攝影機距目標點至少 0.05 場景單位。');
        if (s.light.aim === 'target' && !(dist(s.light.position, s.target) >= 0.05))
            issues.push('主燈不能與目標點重合。');
    }
    return issues;
}
export function spatialOperations(scene, sceneId, operations) {
    if (!Array.isArray(operations) || operations.length < 1 || operations.length > 16)
        throw Error('STUDIO_OPERATIONS_SCHEMA');
    let next = structuredClone(scene);
    for (const op of operations) {
        if (!op || typeof op !== 'object' || Array.isArray(op))
            throw Error('STUDIO_OPERATIONS_SCHEMA');
        if (op.type === 'cast.initialize') {
            if (!exact(op, ['type']) || next.version === 3)
                throw Error('STUDIO_INITIALIZE_CONFLICT');
            next = enablePeople(next, sceneId);
            continue;
        }
        if (op.type === 'camera.set') {
            if (!exact(op, ['type', 'patch']) || !exact(op.patch, ['position', 'rotation', 'aim', 'focalLengthMm', 'target', 'ratio']) || !Object.keys(op.patch).length)
                throw Error('STUDIO_CAMERA_PATCH');
            const patch = structuredClone(op.patch);
            if ('target' in patch) {
                next.target = patch.target;
                delete patch.target;
            }
            if ('ratio' in patch) {
                next.ratio = patch.ratio;
                delete patch.ratio;
            }
            if (Object.keys(patch).length)
                Object.assign(next.camera, patch);
            continue;
        }
        if (op.type === 'lighting.set') {
            if (!exact(op, ['type', 'patch']) || !exact(op.patch, ['position', 'rotation', 'aim', 'power', 'ambient']) || !Object.keys(op.patch).length)
                throw Error('STUDIO_LIGHTING_PATCH');
            const patch = structuredClone(op.patch);
            if ('ambient' in patch) {
                next.ambient = patch.ambient;
                delete patch.ambient;
            }
            if (Object.keys(patch).length)
                Object.assign(next.light, patch);
            continue;
        }
        if (op.type === 'backdrop.set') {
            if (!exact(op, ['type', 'patch']) || !exact(op.patch, ['color', 'show', 'ground']) || !Object.keys(op.patch).length)
                throw Error('STUDIO_BACKDROP_PATCH');
            if (next.backdrop?.mode !== 'color' || next.backdrop?.lighting)
                throw Object.assign(Error('此入口不改寫未綁定 GLB／HDR 來源'), { code: 'STUDIO_SOURCE_UNAVAILABLE' });
            Object.assign(next.backdrop, structuredClone(op.patch));
            continue;
        }
        if (next.version !== 3 || next.people?.sceneId !== sceneId)
            throw Error('STUDIO_PEOPLE_REQUIRED');
        const people = next.people.persons;
        if (op.type === 'person.create') {
            if (people.length >= spatialContract.maximumPersons)
                throw Object.assign(Error('每個攝影棚場景最多4人，未新增或部分提交。'), { code: 'STUDIO_PERSON_LIMIT' });
            if (!exact(op, ['type', 'person']) || !op.person || typeof op.person !== 'object' || Array.isArray(op.person) || people.some(p => p.id === op.person.id))
                throw Error('STUDIO_PERSON_DUPLICATE');
            people.push(structuredClone(op.person));
        }
        else if (op.type === 'person.update' || op.type === 'person.duplicate' || op.type === 'person.remove') {
            const person = people.find(p => p.id === op.personId);
            if (!person)
                throw Error('STUDIO_PERSON_MISSING');
            if (op.type === 'person.update') {
                if (!exact(op, ['type', 'personId', 'patch']) || !exact(op.patch, ['name', 'identity', 'root', 'pose', 'materialRef', 'color']) || !Object.keys(op.patch).length)
                    throw Error('STUDIO_PERSON_PATCH');
                Object.assign(person, structuredClone(op.patch));
            }
            else if (op.type === 'person.duplicate') {
                if (people.length >= spatialContract.maximumPersons)
                    throw Object.assign(Error('每個攝影棚場景最多4人，未複製或部分提交。'), { code: 'STUDIO_PERSON_LIMIT' });
                if (!exact(op, ['type', 'personId', 'newId', 'name']) || !identifier(op.newId) || people.some(p => p.id === op.newId))
                    throw Error('STUDIO_PERSON_DUPLICATE');
                people.push({ ...structuredClone(person), id: op.newId, name: op.name });
            }
            else {
                if (!exact(op, ['type', 'personId']))
                    throw Error('STUDIO_PERSON_PATCH');
                next.people.persons = people.filter(p => p.id !== op.personId);
            }
        }
        else if (op.type === 'cast.order') {
            if (!exact(op, ['type', 'personIds']) || !Array.isArray(op.personIds) || op.personIds.length !== people.length || new Set(op.personIds).size !== people.length || op.personIds.some(id => !people.some(p => p.id === id)))
                throw Error('STUDIO_PERSON_ORDER');
            next.people.persons = op.personIds.map(id => people.find(p => p.id === id));
        }
        else if (op.type === 'prop.create') {
            if (next.props !== undefined && !Array.isArray(next.props))
                throw Error('STUDIO_SPATIAL_INVALID: 道具列表格式無效。');
            const props = next.props ?? (next.props = []);
            if (props.length >= spatialContract.maximumProps)
                throw Object.assign(Error('每個攝影棚場景最多8個道具，未新增或部分提交。'), { code: 'STUDIO_PROP_LIMIT' });
            if (!exact(op, ['type', 'prop']) || !op.prop || typeof op.prop !== 'object' || Array.isArray(op.prop))
                throw Error('STUDIO_PROP_SCHEMA');
            if (props.some(p => p.id === op.prop.id))
                throw Error('STUDIO_PROP_DUPLICATE');
            props.push(structuredClone(op.prop));
        }
        else if (op.type === 'prop.update' || op.type === 'prop.remove') {
            if (next.props !== undefined && !Array.isArray(next.props))
                throw Error('STUDIO_SPATIAL_INVALID: 道具列表格式無效。');
            const props = next.props ?? [], prop = props.find(p => p.id === op.propId);
            if (!prop)
                throw Error('STUDIO_PROP_MISSING');
            if (op.type === 'prop.update') {
                if (!exact(op, ['type', 'propId', 'patch']) || !exact(op.patch, ['name', 'shape', 'position', 'rotation', 'scale', 'color', 'materialRef']) || !Object.keys(op.patch).length)
                    throw Error('STUDIO_PROP_PATCH');
                Object.assign(prop, structuredClone(op.patch));
            }
            else {
                if (!exact(op, ['type', 'propId']))
                    throw Error('STUDIO_PROP_PATCH');
                next.props = props.filter(p => p.id !== op.propId);
            }
        }
        else
            throw Error('STUDIO_OPERATION_UNSUPPORTED');
    }
    assertPersonCapacity(next);
    assertPropCapacity(next);
    const issues = [...spatialIssues(next), ...sceneInvariants(next)];
    if (issues.length)
        throw Error('STUDIO_SPATIAL_INVALID: ' + issues.join('；'));
    return next;
}
function reconcileById(currentList, beforeList, afterList, restore) {
    let result = [...currentList];
    const a = Object.fromEntries(beforeList.map(item => [item.id, item])), b = Object.fromEntries(afterList.map(item => [item.id, item]));
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (same(a[id], b[id]))
            continue;
        const at = result.findIndex(item => item.id === id);
        if (!a[id] || !b[id]) {
            if (!same(at < 0 ? undefined : result[at], b[id]))
                throw Error('STUDIO_UNDO_CONFLICT');
            if (at >= 0)
                result.splice(at, 1);
            if (a[id])
                result.splice(Math.min(beforeList.findIndex(item => item.id === id), result.length), 0, structuredClone(a[id]));
        }
        else {
            if (at < 0)
                throw Error('STUDIO_UNDO_CONFLICT');
            restore(result[at], a[id], b[id]);
        }
    }
    const ids = (list) => list.map(item => item.id);
    if (same(Object.keys(a).sort(), Object.keys(b).sort()) && !same(ids(beforeList), ids(afterList))) {
        if (!same(ids(result), ids(afterList)))
            throw Error('STUDIO_UNDO_CONFLICT');
        result = ids(beforeList).map(id => result.find(item => item.id === id));
    }
    return result;
}
// Revert only fields changed by the original action. Later unrelated edits remain.
export function revertSpatial(current, before, after) {
    if (current.version !== 3 || before?.version !== 3 || after?.version !== 3) {
        if (!same(current, after))
            throw Error('STUDIO_UNDO_CONFLICT');
        return structuredClone(before);
    }
    const out = structuredClone(current);
    if (current.people.sceneId !== after.people.sceneId || before.people.sceneId !== after.people.sceneId)
        throw Error('STUDIO_UNDO_CONFLICT');
    const restore = (target, a, b) => { for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (same(a[key], b[key]))
            continue;
        if (a[key] && b[key] && typeof a[key] === 'object' && typeof b[key] === 'object' && !Array.isArray(a[key]) && !Array.isArray(b[key])) {
            if (!target[key] || typeof target[key] !== 'object')
                throw Error('STUDIO_UNDO_CONFLICT');
            restore(target[key], a[key], b[key]);
        }
        else {
            if (!same(target[key], b[key]))
                throw Error('STUDIO_UNDO_CONFLICT');
            if (a[key] === undefined)
                delete target[key];
            else
                target[key] = structuredClone(a[key]);
        }
    } };
    out.people.persons = reconcileById(out.people.persons, before.people.persons, after.people.persons, restore);
    if (before.props !== undefined || after.props !== undefined) {
        const reconciled = reconcileById(out.props ?? [], before.props ?? [], after.props ?? [], restore);
        if (before.props === undefined && reconciled.length === 0)
            delete out.props;
        else
            out.props = reconciled;
    }
    const withoutCastAndProps = (v) => Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'people' && k !== 'props'));
    restore(out, withoutCastAndProps(before), withoutCastAndProps(after));
    return out;
}
