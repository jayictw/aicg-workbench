import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Sun,
  User,
  Users,
  Move,
  RotateCw,
  Maximize2,
  Check,
  Download,
  Undo2,
  X,
  Plus,
  Copy,
  Trash2,
  Loader2,
  Sparkles
} from 'lucide-react';
import { ui, useUiLocale, uiErrorSummary, uiDetails } from '../../shared/ui-locale.mjs';
import {
  newPerson,
  newProp,
  enablePeople,
  spatialContract,
  assertPersonCapacity,
  assertPropCapacity,
  type StudioPerson,
  type StudioProp,
  type PropShape
} from '../../src/stage3d/spatial-state';
import { StageEngine } from '../../src/stage3d/engine';
import {
  defaultStage,
  presetPosition,
  stageIssues,
  type StageSettings,
  type Vec3
} from '../../src/stage3d/state';
import { applyBuiltin, type BuiltinPoseId } from '../../src/stage3d/builtin-pose-presets';
import { rootOf, poseOf, type JointId, type Pose } from '../../src/stage3d/pose-state';
import { StudioPoseControls } from '../../src/StudioPoseControls';
import {
  studioRefreshConflict,
  sameOwner,
  assertRecord,
  sha256,
  studioSource,
  type StudioAdapter,
  type StudioOwner,
  type StudioRecord,
  type StudioPublish
} from '../../src/StudioAdapter';

const cameraPresets = [
  { key: 'front', label: '正面' },
  { key: 'diagonal', label: '45° 侧' },
  { key: 'left', label: '左侧' },
  { key: 'right', label: '右侧' },
  { key: 'top', label: '俯视' },
  { key: 'back', label: '背面' }
] as const;

const backdropSwatches = [
  { color: '#1b1e26', label: '暗灰棚拍' },
  { color: '#09090b', label: '纯黑' },
  { color: '#d4d8e0', label: '浅灰棚拍' },
  { color: '#f8fafc', label: '纯白' },
  { color: '#1e3a5f', label: '冷蓝背景' },
  { color: '#15803d', label: '绿幕' }
];

const lensPresets = [24, 35, 50, 85];
const ratioOptions = ['16:9', '9:16', '4:3', '3:4', '1:1'];

const signature = (s: StageSettings | null) => JSON.stringify(s);
const rejectedPublishCodes = new Set([
  'STUDIO_RENDER_NOT_APPLIED',
  'STUDIO_ASSET_ADAPTER_REQUIRED',
  'STUDIO_REVISION_CONFLICT',
  'STUDIO_PUBLISH_SCHEMA',
  'STUDIO_PNG_HASH',
  'STUDIO_SCOPE',
  'STUDIO_REQUEST_ID',
  'STUDIO_SOURCE_INVALID',
  'STUDIO_HISTORY_LIMIT',
  'PROJECT_READ_ONLY',
  'STUDIO_CLOSED'
]);
const initial = () => ({ ...defaultStage(), subject: { kind: 'builtin', id: 'person' } } as StageSettings);

type StudioTab = 'subject' | 'camera' | 'lighting';

type StudioModalV2Props = {
  owner: StudioOwner;
  studioId: string;
  adapter: StudioAdapter;
  onClose: () => void;
  onDraftChange?: (v: boolean) => void;
  contentLocked?: boolean;
  renderRequest?: any;
};

export function StudioModalV2({
  owner,
  studioId,
  adapter,
  onClose,
  onDraftChange,
  contentLocked = false,
  renderRequest
}: StudioModalV2Props) {
  const language = useUiLocale(React);
  const shellRef = useRef<HTMLDivElement>(null);
  const draftCallback = useRef(onDraftChange);
  draftCallback.current = onDraftChange;

  const host = useRef<HTMLDivElement>(null);
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const engine = useRef<StageEngine | null>(null);
  const mounted = useRef(true);
  const locked = useRef(false);
  const abort = useRef<AbortController | null>(null);

  const selectionKey = ['studio-person', owner.copyId, studioId].join('|');
  const [personId, setPersonId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(selectionKey);
    } catch {
      return null;
    }
  });
  const [propId, setPropId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<StudioTab>('subject');
  const [redoId, setRedoId] = useState<string | null>(null);
  const [record, setRecord] = useState<StudioRecord | null>(null);
  const [scene, setScene] = useState<StageSettings>(initial);
  const [status, setStatus] = useState(() => ui('正在加载 3D 摄影棚…'));
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [fatal, setFatal] = useState('');
  const [selected, setSelected] = useState<'camera' | 'light' | 'subject' | 'prop'>('subject');
  const [mode, setMode] = useState<'translate' | 'rotate' | 'scale'>('rotate');
  const [publication, setPublication] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [partial, setPartial] = useState(false);
  const [poseEditing, setPoseEditing] = useState(false);
  const [joint, setJoint] = useState<JointId>('leftShoulder');
  const [posePending, setPosePending] = useState(false);

  const personRef = useRef(personId);
  personRef.current = personId;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const recordRef = useRef(record);
  recordRef.current = record;
  const pendingPublish = useRef<StudioPublish | null>(null);
  const editGuard = useRef({ contentLocked, fatal });
  editGuard.current = { contentLocked, fatal };

  const releaseEngine = (e: StageEngine) => {
    try {
      e.dispose();
    } catch (error) {
      console.error('Studio cleanup failed', error);
    }
  };
  const failEngine = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    if (!editGuard.current.fatal) {
      editGuard.current = { ...editGuard.current, fatal: message };
      setFatal(message);
    }
    setReady(false);
    const e = engine.current;
    engine.current = null;
    if (e) releaseEngine(e);
  };
  const useEngine = (operation: (e: StageEngine) => void) => {
    const e = engine.current;
    if (!e || editGuard.current.fatal) return;
    try {
      operation(e);
    } catch (error) {
      failEngine(error);
    }
  };

  const change = (f: (s: StageSettings) => StageSettings) => {
    if (locked.current || editGuard.current.fatal || editGuard.current.contentLocked) return;
    setScene(s => {
      const next = f(structuredClone(s));
      const count = next.people?.persons.length ?? 0;
      if (count > spatialContract.maximumPersons && count > (s.people?.persons.length ?? 0)) {
        setStatus(ui('每个摄影棚最多支持 4 个人偶'));
        return s;
      }
      const propCount = next.props?.length ?? 0;
      if (propCount > spatialContract.maximumProps && propCount > (s.props?.length ?? 0)) {
        setStatus(ui('每个摄影棚最多支持 8 个产品道具'));
        return s;
      }
      return next;
    });
    setPublication('');
  };

  const changePose = (pose: Pose) =>
    change(s =>
      s.version === 3
        ? {
            ...s,
            people: {
              ...s.people!,
              persons: s.people!.persons.map(p => (p.id === personRef.current ? { ...p, pose } : p))
            }
          }
        : { ...s, pose }
    );

  const chooseBuiltin = (id: BuiltinPoseId) =>
    change(s => {
      if (s.version !== 3) return applyBuiltin(s, id);
      const persons = s.people!.persons.map(person => {
        if (person.id !== personRef.current) return person;
        const next = applyBuiltin({ ...s, root: person.root, pose: person.pose }, id);
        return { ...person, root: rootOf(next), pose: poseOf(next) };
      });
      return { ...s, people: { ...s.people!, persons } };
    });

  const unsupported =
    scene.subject.kind !== 'builtin' || scene.backdrop.mode !== 'color' || Boolean(scene.backdrop.lighting);
  const overPersonCapacity =
    scene.version === 3 && (scene.people?.persons.length ?? 0) > spatialContract.maximumPersons;
  const overPropCapacity =
    scene.version === 3 && (scene.props?.length ?? 0) > spatialContract.maximumProps;
  const overCapacity = overPersonCapacity || overPropCapacity;
  const draft = Boolean(record) && signature(scene) !== signature(record!.scene);

  // Keep person selection synced
  useEffect(() => {
    const ids = scene.people?.persons.map(p => p.id) ?? [];
    if (scene.version === 3 && (!personId || !ids.includes(personId))) {
      setPersonId(ids[0] ?? null);
    }
  }, [scene.people?.persons.map(p => p.id).join('|')]);

  // Keep prop selection synced
  const propIdsKey = scene.version === 3 ? (scene.props ?? []).map(p => p.id).join('|') : '';
  useEffect(() => {
    const ids = propIdsKey ? propIdsKey.split('|') : [];
    if (propId && !ids.includes(propId)) {
      setPropId(null);
      if (selected === 'prop') {
        setSelected('subject');
        setMode(m => (m === 'scale' ? 'translate' : m));
      }
    } else if (selected === 'prop' && !propId) {
      setSelected('subject');
      setMode(m => (m === 'scale' ? 'translate' : m));
    }
  }, [scene.version, propIdsKey, propId, selected]);

  useEffect(() => {
    try {
      if (personId) localStorage.setItem(selectionKey, personId);
      else localStorage.removeItem(selectionKey);
    } catch {}
  }, [selectionKey, personId]);

  // Esc key to safely return to canvas
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !locked.current && !uncertain && !posePending) {
        e.preventDefault();
        draftCallback.current?.(false);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [uncertain, posePending, onClose]);

  // Refresh studio record on external graph change
  useEffect(() => {
    let alive = true;
    let seq = 0;
    const stop = adapter.onChange?.(() => {
      const token = ++seq;
      adapter
        .readStudio({ owner, studioId })
        .then(r => {
          if (!alive || token !== seq) return;
          assertRecord(r, owner, studioId);
          const old = recordRef.current;
          if (old && studioRefreshConflict(sceneRef.current, old.scene, r.scene)) {
            setStatus(ui('画布场景已有新变动，本地调整已保留'));
            return;
          }
          if (old && r.sceneRevision < old.sceneRevision) return;
          setRecord(r);
          setScene(r.scene ?? initial());
          setRedoId(null);
        })
        .catch(e => {
          if (alive) setStatus(e.message);
        });
    });
    return () => {
      alive = false;
      stop?.();
    };
  }, [adapter, owner.libraryId, owner.copyId, owner.projectId, owner.graphId, studioId]);

  // Report draft status & clean up cleanly on unmount
  useEffect(() => {
    draftCallback.current?.(draft || uncertain || posePending || (busy && !renderRequest));
  }, [draft, busy, uncertain, posePending, renderRequest]);

  useEffect(() => () => draftCallback.current?.(false), []);

  // Load initial studio state
  useEffect(() => {
    mounted.current = true;
    let alive = true;
    adapter
      .readStudio({ owner, studioId })
      .then(r => {
        if (!alive) return;
        assertRecord(r, owner, studioId);
        setRecord(r);
        setScene(r.scene ?? initial());
        setStatus(ui('已就绪 · 拖拽左侧调整人偶与机位，右侧实时预览画面'));
        setBusy(false);
      })
      .catch(e => {
        if (alive) {
          setFatal(e.message);
          setBusy(false);
        }
      });
    return () => {
      alive = false;
      mounted.current = false;
      abort.current?.abort();
    };
  }, [adapter, owner.libraryId, owner.copyId, owner.projectId, owner.graphId, studioId]);

  // Boot Three.js StageEngine
  useEffect(() => {
    if (!record || unsupported || editGuard.current.fatal || !host.current || !left.current || !right.current) {
      return;
    }
    let alive = true;
    let e: StageEngine | undefined;
    try {
      e = new StageEngine(
        left.current,
        right.current,
        host.current,
        (which, position, rotation) =>
          change(s =>
            which === 'subject'
              ? { ...s, root: { position, rotation } }
              : { ...s, [which]: { ...s[which], position, rotation } }
          ),
        message => {
          if (alive) failEngine(message);
        },
        pose => changePose(pose),
        j => {
          if (editGuard.current.contentLocked || locked.current || editGuard.current.fatal) return false;
          setJoint(j);
        }
      );
      engine.current = e;
      e.update(sceneRef.current, selected, mode);
      e.setEditingLocked(
        editGuard.current.contentLocked ||
          (sceneRef.current.version === 3 &&
            ((sceneRef.current.people?.persons.length ?? 0) > spatialContract.maximumPersons ||
              (sceneRef.current.props?.length ?? 0) > spatialContract.maximumProps))
      );
      e.load(undefined, (sceneRef.current.subject as { id: 'person' | 'box' | 'cylinder' }).id)
        .then(r => {
          if (alive && engine.current === e && !editGuard.current.fatal) {
            useEngine(cur => {
              if (r.accepted) {
                cur.update(sceneRef.current, selected, mode);
                cur.focusSubject();
              }
              setReady(r.accepted);
            });
          }
        })
        .catch(err => {
          if (alive) failEngine(err);
        });
    } catch (err) {
      failEngine(err);
    }
    return () => {
      alive = false;
      setReady(false);
      if (e) {
        if (engine.current === e) engine.current = null;
        releaseEngine(e);
      }
    };
  }, [Boolean(record), scene.subject.kind === 'builtin' ? scene.subject.id : 'unsupported', unsupported]);

  useEffect(() => {
    useEngine(e => e.update(scene, selected, mode));
  }, [scene, selected, mode]);

  useEffect(() => {
    for (const [slot, key] of [
      [left.current, '场景编辑 WebGL 视口'],
      [right.current, '拍摄摄影机 WebGL 实时取景']
    ] as const) {
      slot?.querySelector('canvas')?.setAttribute('aria-label', ui(key));
    }
  }, [ready, language]);

  useEffect(() => {
    useEngine(e => e.setEditingLocked(contentLocked || overCapacity));
  }, [contentLocked, overCapacity, Boolean(record), ready]);

  useEffect(() => {
    useEngine(e =>
      e.setPeopleInteraction(
        personId,
        (id, position, rotation) =>
          change(s => ({
            ...s,
            people: {
              ...s.people!,
              persons: s.people!.persons.map(p => (p.id === id ? { ...p, root: { position, rotation } } : p))
            }
          })),
        id => {
          setPersonId(id);
          setSelected('subject');
          setMode(m => (m === 'scale' ? 'translate' : m));
        },
        (window.canvasAPI as any).studioQaEvidence
          ? (data: any) => {
              void (window.canvasAPI as any)
                .studioQaEvidence({
                  ...data,
                  owner,
                  studioId,
                  sceneRevision: recordRef.current?.sceneRevision ?? 0,
                  dirty: recordRef.current?.dirty ?? false
                })
                .catch(() => {});
            }
          : undefined
      )
    );
  }, [personId, Boolean(record), scene, selected, mode]);

  useEffect(() => {
    useEngine(e =>
      e.setPropsInteraction(
        propId,
        (id, position, rotation, scale) =>
          change(s => ({
            ...s,
            props: (s.props ?? []).map(p => (p.id === id ? { ...p, position, rotation, scale } : p))
          })),
        id => {
          setPropId(id);
          setPoseEditing(false);
          setSelected('prop');
        }
      )
    );
  }, [propId, Boolean(record), ready, scene, selected, mode]);

  useEffect(() => {
    useEngine(e =>
      e.setPoseEditing(poseEditing && !contentLocked && !overCapacity && selected === 'subject', joint)
    );
  }, [poseEditing, joint, selected, personId, ready, contentLocked, overCapacity]);

  async function apply() {
    assertPersonCapacity(sceneRef.current);
    assertPropCapacity(sceneRef.current);
    if (!record) throw Error(ui('构图尚未加载'));
    const issues = stageIssues(sceneRef.current);
    if (issues.length) throw Error(issues.map((x: string) => ui(x)).join('; '));
    if (signature(sceneRef.current) === signature(record.scene)) return record;
    const r = assertRecord(
      await adapter.applyStudio({
        requestId: crypto.randomUUID(),
        owner,
        studioId,
        expectedSceneRevision: record.sceneRevision,
        scene: structuredClone(sceneRef.current)
      }),
      owner,
      studioId
    );
    if (signature(r.scene) !== signature(sceneRef.current) || r.sceneRevision <= record.sceneRevision) {
      throw Error('STUDIO_APPLY_REPLY_MISMATCH');
    }
    if (mounted.current) {
      setRecord(r);
      setRedoId(null);
    }
    return r;
  }

  // Handle MCP remote render requests
  const renderedRequests = useRef(new Set<string>());
  useEffect(() => {
    if (!renderRequest || renderedRequests.current.has(renderRequest.requestId)) return;
    if (fatal || unsupported || overCapacity || draft || contentLocked) {
      renderedRequests.current.add(renderRequest.requestId);
      void adapter.failStudioRender?.({
        requestId: renderRequest.requestId,
        code: contentLocked ? 'LIBRARY_CONTENT_LOCKED' : draft ? 'R3_DRAFT_UNAPPLIED' : 'STUDIO_RENDER_FAILED'
      });
      return;
    }
    if (!ready || !record || locked.current) return;
    if (!sameOwner(renderRequest.owner, owner) || renderRequest.studioId !== studioId) {
      renderedRequests.current.add(renderRequest.requestId);
      void adapter.failStudioRender?.({ requestId: renderRequest.requestId, code: 'STUDIO_RENDER_SCOPE' });
      return;
    }
    renderedRequests.current.add(renderRequest.requestId);
    void action('agent-export', renderRequest);
  }, [renderRequest, ready, record, fatal, unsupported, overCapacity, draft, contentLocked, busy, studioId]);

  async function action(kind: 'apply' | 'export' | 'retry' | 'agent-export', request: any = null) {
    if (
      locked.current ||
      contentLocked ||
      overCapacity ||
      !record ||
      !ready ||
      fatal ||
      unsupported ||
      ((uncertain || partial) && kind !== 'retry')
    ) {
      if (kind === 'agent-export' && request?.requestId) {
        void adapter.failStudioRender?.({ requestId: request.requestId, code: 'STUDIO_RENDER_FAILED' });
      }
      return;
    }
    const invalid =
      kind !== 'retry' && kind !== 'agent-export'
        ? Array.from(shellRef.current?.querySelectorAll<HTMLInputElement>('input:invalid') ?? []).find(
            el =>
              !el.validity ||
              el.validity.valueMissing ||
              el.validity.badInput ||
              el.validity.rangeUnderflow ||
              el.validity.rangeOverflow ||
              el.validity.patternMismatch ||
              el.validity.tooLong ||
              el.validity.typeMismatch
          )
        : undefined;
    if (invalid) {
      invalid.reportValidity();
      setStatus(ui('请检查输入的数值范围'));
      return;
    }
    locked.current = true;
    setBusy(true);
    setStatus(kind === 'apply' ? ui('正在保存构图…') : ui('正在渲染参考图并加入画布…'));
    const controller = new AbortController();
    abort.current = controller;
    let dispatch = false;
    try {
      if (kind === 'retry' && pendingPublish.current) {
        dispatch = true;
        const out = await adapter.publishStudioPng(pendingPublish.current);
        if (mounted.current) {
          setUncertain(false);
          pendingPublish.current = null;
          setPublication(out.nodeId ? ui('已加入画布') : ui('已加入画布素材库'));
          setStatus(ui('参考图已导出到画布，返回后记得手动保存项目'));
        }
        return;
      }
      const applied = kind === 'agent-export' ? assertRecord(record!, owner, studioId) : await apply();
      if (
        kind === 'agent-export' &&
        (draft ||
          request.expectedSceneRevision !== applied.sceneRevision ||
          request.expectedGraphRevision !== applied.graphRevision)
      ) {
        throw Object.assign(Error('Studio changed before capture'), { code: 'MCP_STUDIO_CONFLICT' });
      }
      if (kind === 'apply') {
        if (mounted.current) setStatus(ui('构图已应用，返回画布后记得手动保存项目'));
        return;
      }
      const captured = await engine.current!.captureReference(
        structuredClone(applied.scene!),
        1024,
        controller.signal
      );
      const pngBytes = new Uint8Array(await captured.blob.arrayBuffer());
      if (controller.signal.aborted) throw Error(ui('已取消导出'));
      const pngSha256 = await sha256(pngBytes);
      const source = await studioSource(applied, pngSha256, captured.width, captured.height);
      const q: StudioPublish = {
        requestId: request?.requestId ?? crypto.randomUUID(),
        owner,
        studioId,
        expectedSceneRevision: applied.sceneRevision,
        expectedGraphRevision: applied.graphRevision,
        expectedAssetRevision: applied.assetRevision,
        pngBytes,
        pngSha256,
        ...source,
        name: request?.name ?? ui('摄影棚构图'),
        usage: 'studio'
      };
      pendingPublish.current = q;
      dispatch = true;
      const out = await adapter.publishStudioPng(q);
      pendingPublish.current = null;
      if (mounted.current) {
        setPublication(out.nodeId ? ui('已导出到画布') : ui('已存入素材库'));
        setStatus(ui('参考图已加入画布！返回画布即可直接连线生成视频/图片'));
      }
    } catch (e) {
      if (request) {
        await adapter
          .failStudioRender?.({
            requestId: request.requestId,
            code: controller.signal.aborted
              ? 'STUDIO_RENDER_CANCELLED'
              : (e as { code?: string }).code ?? 'STUDIO_RENDER_FAILED'
          })
          .catch(() => {});
      }
      if (mounted.current) {
        setStatus(ui(e instanceof Error ? e.message : String(e)));
        const code = (e as { code?: string }).code ?? '';
        if (code === 'STUDIO_PUBLISH_PARTIAL') {
          setPartial(true);
          setUncertain(false);
        } else if (dispatch && !rejectedPublishCodes.has(code)) {
          setUncertain(true);
          setStatus(ui('导出结果尚未确认，请点击「查询导出回执」'));
        } else {
          pendingPublish.current = null;
          setUncertain(false);
        }
      }
    } finally {
      locked.current = false;
      abort.current = null;
      if (mounted.current) setBusy(false);
    }
  }

  async function undoScene() {
    if (locked.current || contentLocked || !record?.receipt || !adapter.undoStudio) return;
    locked.current = true;
    setBusy(true);
    try {
      const r = assertRecord(
        await adapter.undoStudio({
          owner,
          studioId,
          requestId: crypto.randomUUID(),
          expectedSceneRevision: record.sceneRevision,
          targetRequestId: redoId ?? record.receipt.requestId
        }),
        owner,
        studioId
      );
      if (mounted.current) {
        setRecord(r);
        setScene(r.scene ?? initial());
        setRedoId(redoId ? null : r.receipt?.requestId ?? null);
        setStatus(redoId ? ui('已重做构图') : ui('已撤销上次构图'));
      }
    } catch (e) {
      if (mounted.current) setStatus(ui(e instanceof Error ? e.message : String(e)));
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function applyCameraPreset(presetKey: (typeof cameraPresets)[number]['key']) {
    change(s => {
      const dist = Math.max(3, Math.hypot(...s.camera.position.map((n, i) => n - s.target[i])));
      const position = presetPosition(presetKey, s.target, dist);
      return { ...s, camera: { ...s.camera, position, aim: 'target' } };
    });
    const preset = cameraPresets.find(p => p.key === presetKey);
    setStatus(ui('已切换至「{view}」机位', { view: ui(preset?.label ?? presetKey) }));
  }

  function cameraAim(checked: boolean) {
    const rotation = engine.current?.orientation('camera') ?? scene.camera.rotation;
    change(s => ({ ...s, camera: { ...s.camera, aim: checked ? 'target' : 'free', rotation } }));
    setMode('translate');
    setStatus(checked ? ui('相机已锁定朝向主体') : ui('相机已切换为自由朝向'));
  }

  function lightAim(checked: boolean) {
    const rotation = engine.current?.orientation('light') ?? scene.light.rotation;
    change(s => ({ ...s, light: { ...s.light, aim: checked ? 'target' : 'free', rotation } }));
    setMode('translate');
    setStatus(checked ? ui('主灯已锁定朝向主体') : ui('主灯已切换为自由朝向'));
  }

  function safeClose() {
    if (locked.current || uncertain || posePending) return;
    draftCallback.current?.(false);
    onClose();
  }

  const root = rootOf(scene);
  const currentPerson =
    scene.version === 3 ? scene.people?.persons.find(p => p.id === personId) ?? null : null;
  const propsList = scene.version === 3 ? (scene.props ?? []) : [];
  const currentProp = scene.version === 3 ? propsList.find(p => p.id === propId) ?? null : null;
  const canEditPose =
    scene.version === 3
      ? Boolean(currentPerson)
      : scene.subject.kind === 'builtin' && scene.subject.id === 'person';
  const disabledAll = busy || contentLocked || Boolean(fatal) || unsupported || uncertain || partial;

  return (
    <div className="v2-studio-backdrop" role="dialog" aria-label={ui('3D 摄影棚')} aria-busy={busy}>
      <div className="v2-studio-shell" ref={shellRef}>
        {/* Clean Top Header with Quick Manipulator Toolbar */}
        <header className="v2-studio-head">
          <div className="v2-studio-head-left">
            <Box size={18} style={{ color: 'var(--v2-accent)' }} />
            <h2>{ui('3D 摄影棚')}</h2>
            <span className="v2-badge">
              {scene.version === 3
                ? ui('多人 · {count}/4', { count: scene.people?.persons.length ?? 0 })
                : ui('单人构图')}
            </span>
            {draft && <span className="v2-badge is-warn">{ui('有未应用调整')}</span>}
          </div>

          {/* Quick Gizmo & Pose Toolbar */}
          <div className="v2-studio-toolbar">
            <div className="v2-seg-group" aria-label={ui('选中操作对象')}>
              <button
                type="button"
                className={'v2-seg-btn' + (selected === 'subject' ? ' is-active' : '')}
                disabled={disabledAll}
                onClick={() => {
                  setSelected('subject');
                  setMode(m => (m === 'scale' ? 'translate' : m));
                }}
              >
                <User size={12} /> {ui('人物')}
              </button>
              <button
                type="button"
                className={'v2-seg-btn' + (selected === 'camera' ? ' is-active' : '')}
                disabled={disabledAll}
                onClick={() => {
                  setPoseEditing(false);
                  setSelected('camera');
                  setMode(m => (m === 'scale' ? 'translate' : m));
                }}
              >
                <Camera size={12} /> {ui('相机')}
              </button>
              <button
                type="button"
                className={'v2-seg-btn' + (selected === 'light' ? ' is-active' : '')}
                disabled={disabledAll}
                onClick={() => {
                  setPoseEditing(false);
                  setSelected('light');
                  setMode(m => (m === 'scale' ? 'translate' : m));
                }}
              >
                <Sun size={12} /> {ui('灯光')}
              </button>
            </div>

            <div className="v2-seg-group" aria-label={ui('操作模式')}>
              <button
                type="button"
                className={'v2-seg-btn' + (!poseEditing && mode === 'translate' ? ' is-active' : '')}
                disabled={disabledAll}
                onClick={() => {
                  setPoseEditing(false);
                  setMode('translate');
                }}
              >
                <Move size={12} /> {ui('移动')}
              </button>
              <button
                type="button"
                className={'v2-seg-btn' + (!poseEditing && mode === 'rotate' ? ' is-active' : '')}
                disabled={
                  disabledAll ||
                  (selected === 'camera' && scene.camera.aim === 'target') ||
                  (selected === 'light' && scene.light.aim === 'target')
                }
                onClick={() => {
                  setPoseEditing(false);
                  setMode('rotate');
                }}
              >
                <RotateCw size={12} /> {ui('旋转')}
              </button>
              {selected === 'prop' && (
                <button
                  type="button"
                  className={'v2-seg-btn' + (!poseEditing && mode === 'scale' ? ' is-active' : '')}
                  disabled={disabledAll}
                  onClick={() => {
                    setPoseEditing(false);
                    setSelected('prop');
                    setMode('scale');
                  }}
                >
                  <Maximize2 size={12} /> {ui('缩放')}
                </button>
              )}
              {canEditPose && (
                <button
                  type="button"
                  className={'v2-seg-btn' + (poseEditing ? ' is-active' : '')}
                  disabled={disabledAll}
                  onClick={() => {
                    setSelected('subject');
                    setMode(m => (m === 'scale' ? 'translate' : m));
                    setPoseEditing(v => !v);
                    setActiveTab('subject');
                  }}
                >
                  <Sparkles size={12} /> {poseEditing ? ui('调姿中') : ui('调关节')}
                </button>
              )}
            </div>
          </div>

          <div className="v2-studio-head-right">
            {adapter.undoStudio && (
              <button
                type="button"
                style={{ fontSize: 12 }}
                disabled={busy || contentLocked || draft || !record?.receipt || uncertain}
                onClick={() => void undoScene()}
                title={redoId ? ui('重做上次构图') : ui('撤销上次构图')}
              >
                <Undo2 size={13} />
                <span>{redoId ? ui('重做') : ui('撤销')}</span>
              </button>
            )}
            <button
              type="button"
              style={{ fontSize: 12 }}
              disabled={disabledAll || !ready || !draft}
              onClick={() => void action('apply')}
            >
              <Check size={13} />
              <span>{ui('仅应用')}</span>
            </button>
            <button
              type="button"
              className="v2-primary"
              style={{ fontSize: 12 }}
              disabled={disabledAll || !ready}
              onClick={() => void action('export')}
            >
              {busy ? <Loader2 size={13} className="v2-spin" /> : <Download size={13} />}
              <span>{ui('导出参考图到画布')}</span>
            </button>
            <button
              type="button"
              className="v2-ghost"
              disabled={busy || uncertain || posePending}
              onClick={safeClose}
              title={draft ? ui('返回画布（不保存本次未应用调整）') : ui('返回画布')}
            >
              <X size={16} />
              <span style={{ fontSize: 12 }}>{ui('返回画布')}</span>
            </button>
          </div>
        </header>

        {/* Rare Alerts Only */}
        {contentLocked && <div className="v2-studio-alert">{ui('当前正在合并成片，摄影棚暂为只读查看。')}</div>}
        {fatal && <div className="v2-studio-alert" role="alert">{uiErrorSummary(fatal, 'STUDIO_VIEW_FAILED')}</div>}
        {unsupported && <div className="v2-studio-alert">{ui('此场景含外部 GLB/HDR 来源，已保留原数据不覆盖。')}</div>}
        {overPersonCapacity && (
          <div className="v2-studio-alert">
            {ui('场景内人物超过 4 人上限，请先删减至 4 人以内后再应用。')}
          </div>
        )}
        {overPropCapacity && (
          <div className="v2-studio-alert">
            {ui('场景内道具超过 8 个上限，请先删减至 8 个以内后再应用。')}
          </div>
        )}

        {/* Main Workspace: Dual Viewports + Clean 3-Tab Inspector */}
        <div className="v2-studio-main">
          <div className="v2-studio-viewports" ref={host} data-testid="studio-renderer">
            <div className="v2-studio-pane">
              <div className="v2-studio-pane-bar">
                <span className="v2-studio-pane-pill">{ui('场景与机位编辑')}</span>
                <span className="v2-studio-pane-pill v2-muted" style={{ fontWeight: 500 }}>
                  {poseEditing ? ui('点选人偶关节拖拽摆姿') : ui('左键拖拽 · 滚轮缩放')}
                </span>
              </div>
              <div ref={left} className="v2-studio-canvas-slot" />
            </div>

            <div className="v2-studio-pane">
              <div className="v2-studio-pane-bar">
                <span className="v2-studio-pane-pill">{ui('拍摄实时取景')}</span>
                <span className="v2-studio-pane-pill">
                  {scene.ratio} · {scene.camera.focalLengthMm ?? 35}mm
                </span>
              </div>
              <div ref={right} className="v2-studio-canvas-slot" />
            </div>
          </div>

          {/* Right Tabbed Inspector */}
          <aside className="v2-studio-inspector">
            <nav className="v2-studio-tabs" role="tablist">
              <button
                type="button"
                className={'v2-studio-tab' + (activeTab === 'subject' ? ' is-active' : '')}
                onClick={() => setActiveTab('subject')}
              >
                <User size={13} /> {ui('人物姿势')}
              </button>
              <button
                type="button"
                className={'v2-studio-tab' + (activeTab === 'camera' ? ' is-active' : '')}
                onClick={() => setActiveTab('camera')}
              >
                <Camera size={13} /> {ui('机位构图')}
              </button>
              <button
                type="button"
                className={'v2-studio-tab' + (activeTab === 'lighting' ? ' is-active' : '')}
                onClick={() => setActiveTab('lighting')}
              >
                <Sun size={13} /> {ui('灯光背景')}
              </button>
            </nav>

            <fieldset disabled={disabledAll} className="v2-studio-panel">
              {/* TAB 1: SUBJECT & POSE */}
              {activeTab === 'subject' && (
                <>
                  {scene.version !== 3 ? (
                    <div className="v2-studio-section">
                      <div className="v2-studio-section-title">
                        <span>{ui('主体类型')}</span>
                        <button
                          type="button"
                          style={{ minHeight: 24, fontSize: 11, padding: '1px 8px' }}
                          disabled={scene.subject.kind !== 'builtin' || scene.subject.id !== 'person'}
                          onClick={() => {
                            change(s => enablePeople(s, studioId, 'person-' + crypto.randomUUID()));
                            setStatus(ui('已升级为多人偶场景（最多支持 4 人）'));
                          }}
                        >
                          <Users size={12} /> {ui('启用多人偶')}
                        </button>
                      </div>
                      <div className="v2-chip-grid">
                        {[
                          { id: 'person', label: '人物木偶' },
                          { id: 'box', label: '盒形产品' },
                          { id: 'cylinder', label: '圆柱产品' }
                        ].map(item => (
                          <button
                            type="button"
                            key={item.id}
                            className={
                              'v2-chip' +
                              (scene.subject.kind === 'builtin' && scene.subject.id === item.id ? ' is-active' : '')
                            }
                            onClick={() =>
                              change(s => ({
                                ...s,
                                subject: { kind: 'builtin', id: item.id as 'person' | 'box' | 'cylinder' }
                              }))
                            }
                          >
                            {ui(item.label)}
                          </button>
                        ))}
                      </div>
                      <label className="v2-studio-field">
                        <span>{ui('主体朝向：{deg}°', { deg: Math.round(root.rotation[1]) })}</span>
                        <input
                          className="v2-studio-range"
                          type="range"
                          min={-180}
                          max={180}
                          value={root.rotation[1]}
                          onChange={e => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n)) {
                              change(s => ({
                                ...s,
                                root: { ...rootOf(s), rotation: [rootOf(s).rotation[0], n, rootOf(s).rotation[2]] }
                              }));
                            }
                          }}
                        />
                      </label>
                    </div>
                  ) : (
                    <>
                      <div className="v2-studio-section">
                        <div className="v2-studio-section-title">
                          <span>{ui('人物列表 ({count}/4)', { count: scene.people!.persons.length })}</span>
                          <button
                            type="button"
                            style={{ minHeight: 24, fontSize: 11, padding: '1px 8px' }}
                            disabled={scene.people!.persons.length >= spatialContract.maximumPersons}
                            onClick={() => {
                              const id = 'person-' + crypto.randomUUID();
                              change(s => ({
                                ...s,
                                people: {
                                  ...s.people!,
                                  persons: [
                                    ...s.people!.persons,
                                    newPerson(
                                      studioId,
                                      ui('人物{n}', { n: String(s.people!.persons.length + 1).padStart(2, '0') }),
                                      id
                                    )
                                  ]
                                }
                              }));
                              setPersonId(id);
                              setSelected('subject');
                              setMode(m => (m === 'scale' ? 'translate' : m));
                            }}
                          >
                            <Plus size={12} /> {ui('新增')}
                          </button>
                        </div>

                        <div className="v2-chip-grid">
                          {scene.people!.persons.map((p, idx) => (
                            <button
                              type="button"
                              key={p.id}
                              className={'v2-chip' + (personId === p.id ? ' is-active' : '')}
                              onClick={() => {
                                setPersonId(p.id);
                                setSelected('subject');
                                setMode(m => (m === 'scale' ? 'translate' : m));
                              }}
                            >
                              {idx + 1}. {p.name}
                            </button>
                          ))}
                        </div>

                        {currentPerson && (() => {
                          const updateP = (patch: Partial<StudioPerson>) =>
                            change(s => ({
                              ...s,
                              people: {
                                ...s.people!,
                                persons: s.people!.persons.map(p =>
                                  p.id === currentPerson.id ? { ...p, ...patch } : p
                                )
                              }
                            }));
                          return (
                            <>
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'end' }}>
                                <label className="v2-studio-field">
                                  <span>{ui('名称')}</span>
                                  <input
                                    value={currentPerson.name}
                                    required
                                    maxLength={160}
                                    onChange={e => updateP({ name: e.target.value })}
                                  />
                                </label>
                                <input
                                  type="color"
                                  aria-label={ui('人物标记色')}
                                  style={{ width: 34, height: 34, padding: 2 }}
                                  value={currentPerson.color}
                                  onChange={e => updateP({ color: e.target.value })}
                                />
                              </div>

                              <div style={{ display: 'flex', gap: 6 }}>
                                <button
                                  type="button"
                                  style={{ flex: 1, fontSize: 11.5 }}
                                  disabled={scene.people!.persons.length >= spatialContract.maximumPersons}
                                  onClick={() => {
                                    const id = 'person-' + crypto.randomUUID();
                                    change(s => ({
                                      ...s,
                                      people: {
                                        ...s.people!,
                                        persons: [...s.people!.persons, { ...structuredClone(currentPerson), id }]
                                      }
                                    }));
                                    setPersonId(id);
                                    setSelected('subject');
                                    setMode(m => (m === 'scale' ? 'translate' : m));
                                  }}
                                >
                                  <Copy size={12} /> {ui('复制')}
                                </button>
                                <button
                                  type="button"
                                  className="v2-danger"
                                  style={{ flex: 1, fontSize: 11.5 }}
                                  onClick={() => {
                                    change(s => ({
                                      ...s,
                                      people: {
                                        ...s.people!,
                                        persons: s.people!.persons.filter(p => p.id !== currentPerson.id)
                                      }
                                    }));
                                    setPersonId(null);
                                  }}
                                >
                                  <Trash2 size={12} /> {ui('删除')}
                                </button>
                              </div>

                              <details>
                                <summary className="v2-muted" style={{ cursor: 'pointer', fontSize: 11.5 }}>
                                  {ui('精确坐标与参考图记录')}
                                </summary>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                                  <div className="v2-studio-xyz">
                                    {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                                      <label key={axis}>
                                        {ui('位置 {axis}', { axis })}
                                        <input
                                          type="number"
                                          step="0.1"
                                          value={Number(currentPerson.root.position[i].toFixed(2))}
                                          onChange={e => {
                                            const n = e.target.valueAsNumber;
                                            if (Number.isFinite(n)) {
                                              const pos = [...currentPerson.root.position] as Vec3;
                                              pos[i] = n;
                                              updateP({ root: { ...currentPerson.root, position: pos } });
                                            }
                                          }}
                                        />
                                      </label>
                                    ))}
                                  </div>
                                  <label className="v2-studio-field">
                                    <span>{ui('关联画布参考图（仅记录）')}</span>
                                    <select
                                      value={
                                        currentPerson.materialRef
                                          ? `${currentPerson.materialRef.assetNodeId}|${currentPerson.materialRef.mediaVersionId}`
                                          : ''
                                      }
                                      onChange={e => {
                                        const ref = record?.personMaterials?.find(
                                          m => `${m.assetNodeId}|${m.mediaVersionId}` === e.target.value
                                        );
                                        updateP({
                                          materialRef: ref
                                            ? {
                                                assetNodeId: ref.assetNodeId,
                                                mediaVersionId: ref.mediaVersionId,
                                                sha256: ref.sha256
                                              }
                                            : null
                                        });
                                      }}
                                    >
                                      <option value="">{ui('不绑定参考图')}</option>
                                      {record?.personMaterials?.map(m => (
                                        <option
                                          key={`${m.assetNodeId}|${m.mediaVersionId}`}
                                          value={`${m.assetNodeId}|${m.mediaVersionId}`}
                                          disabled={!m.available}
                                        >
                                          {m.name}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                </div>
                              </details>
                            </>
                          );
                        })()}
                      </div>

                      <div className="v2-studio-section">
                        <div className="v2-studio-section-title">
                          <span>{ui('产品道具 ({count}/8)', { count: propsList.length })}</span>
                          <button
                            type="button"
                            style={{ minHeight: 24, fontSize: 11, padding: '1px 8px' }}
                            disabled={propsList.length >= spatialContract.maximumProps}
                            onClick={() => {
                              const id = 'prop-' + crypto.randomUUID();
                              change(s => ({
                                ...s,
                                props: [
                                  ...(s.props ?? []),
                                  newProp(
                                    studioId,
                                    ui('道具{n}', { n: String((s.props?.length ?? 0) + 1).padStart(2, '0') }),
                                    id,
                                    'box',
                                    [0, 0.5, 0]
                                  )
                                ]
                              }));
                              setPropId(id);
                              setPoseEditing(false);
                              setSelected('prop');
                              setMode('translate');
                            }}
                          >
                            <Plus size={12} /> {ui('添加道具')}
                          </button>
                        </div>

                        {propsList.length > 0 && (
                          <div className="v2-chip-grid">
                            {propsList.map((p, idx) => (
                              <button
                                type="button"
                                key={p.id}
                                className={'v2-chip' + (selected === 'prop' && propId === p.id ? ' is-active' : '')}
                                onClick={() => {
                                  setPropId(p.id);
                                  setPoseEditing(false);
                                  setSelected('prop');
                                }}
                              >
                                {idx + 1}. {p.name}
                              </button>
                            ))}
                          </div>
                        )}

                        {currentProp && (() => {
                          const updateProp = (patch: Partial<StudioProp>) =>
                            change(s => ({
                              ...s,
                              props: (s.props ?? []).map(p =>
                                p.id === currentProp.id ? { ...p, ...patch } : p
                              )
                            }));
                          const shapes: readonly { id: PropShape; label: string }[] = [
                            { id: 'box', label: ui('方盒') },
                            { id: 'cylinder', label: ui('圆柱') },
                            { id: 'sphere', label: ui('球体') }
                          ];
                          return (
                            <>
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'end' }}>
                                <label className="v2-studio-field">
                                  <span>{ui('名称')}</span>
                                  <input
                                    value={currentProp.name}
                                    required
                                    maxLength={160}
                                    onChange={e => updateProp({ name: e.target.value })}
                                  />
                                </label>
                                <input
                                  type="color"
                                  aria-label={ui('道具标记色')}
                                  style={{ width: 34, height: 34, padding: 2 }}
                                  value={currentProp.color}
                                  onChange={e => updateProp({ color: e.target.value })}
                                />
                              </div>

                              <div className="v2-chip-grid" aria-label={ui('道具形状')}>
                                {shapes.map(sh => (
                                  <button
                                    type="button"
                                    key={sh.id}
                                    className={'v2-chip' + (currentProp.shape === sh.id ? ' is-active' : '')}
                                    onClick={() => updateProp({ shape: sh.id })}
                                  >
                                    {sh.label}
                                  </button>
                                ))}
                              </div>

                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  className={'v2-chip' + (selected === 'prop' && mode === 'translate' ? ' is-active' : '')}
                                  style={{ flex: 1, fontSize: 11.5 }}
                                  onClick={() => {
                                    setSelected('prop');
                                    setPoseEditing(false);
                                    setMode('translate');
                                  }}
                                >
                                  <Move size={12} /> {ui('移动')}
                                </button>
                                <button
                                  type="button"
                                  className={'v2-chip' + (selected === 'prop' && mode === 'rotate' ? ' is-active' : '')}
                                  style={{ flex: 1, fontSize: 11.5 }}
                                  onClick={() => {
                                    setSelected('prop');
                                    setPoseEditing(false);
                                    setMode('rotate');
                                  }}
                                >
                                  <RotateCw size={12} /> {ui('旋转')}
                                </button>
                                <button
                                  type="button"
                                  className={'v2-chip' + (selected === 'prop' && mode === 'scale' ? ' is-active' : '')}
                                  style={{ flex: 1, fontSize: 11.5 }}
                                  onClick={() => {
                                    setSelected('prop');
                                    setPoseEditing(false);
                                    setMode('scale');
                                  }}
                                >
                                  <Maximize2 size={12} /> {ui('缩放')}
                                </button>
                                <button
                                  type="button"
                                  className="v2-danger"
                                  style={{ fontSize: 11.5 }}
                                  onClick={() => {
                                    change(s => ({
                                      ...s,
                                      props: (s.props ?? []).filter(p => p.id !== currentProp.id)
                                    }));
                                    setPropId(null);
                                    setSelected('subject');
                                    setMode(m => (m === 'scale' ? 'translate' : m));
                                  }}
                                >
                                  <Trash2 size={12} /> {ui('删除')}
                                </button>
                              </div>

                              <details>
                                <summary className="v2-muted" style={{ cursor: 'pointer', fontSize: 11.5 }}>
                                  {ui('精确变换与产品参考图')}
                                </summary>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                                  <div className="v2-studio-xyz">
                                    {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                                      <label key={axis}>
                                        {ui('位置 {axis}', { axis })}
                                        <input
                                          type="number"
                                          step="any"
                                          value={Number(currentProp.position[i].toFixed(2))}
                                          onChange={e => {
                                            const n = e.target.valueAsNumber;
                                            if (Number.isFinite(n)) {
                                              const pos = [...currentProp.position] as Vec3;
                                              pos[i] = n;
                                              updateProp({ position: pos });
                                            }
                                          }}
                                        />
                                      </label>
                                    ))}
                                  </div>
                                  <div className="v2-studio-xyz">
                                    {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                                      <label key={axis}>
                                        {ui('旋转 {axis}', { axis })}
                                        <input
                                          type="number"
                                          min={-360}
                                          max={360}
                                          step="any"
                                          value={Number(currentProp.rotation[i].toFixed(1))}
                                          onChange={e => {
                                            const n = e.target.valueAsNumber;
                                            if (Number.isFinite(n) && n >= -360 && n <= 360) {
                                              const rot = [...currentProp.rotation] as Vec3;
                                              rot[i] = n;
                                              updateProp({ rotation: rot });
                                            }
                                          }}
                                        />
                                      </label>
                                    ))}
                                  </div>
                                  <div className="v2-studio-xyz">
                                    {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                                      <label key={axis}>
                                        {ui('缩放 {axis}', { axis })}
                                        <input
                                          type="number"
                                          min={0.01}
                                          max={20}
                                          step="any"
                                          value={Number(currentProp.scale[i].toFixed(2))}
                                          onChange={e => {
                                            const n = e.target.valueAsNumber;
                                            if (Number.isFinite(n) && n >= 0.01 && n <= 20) {
                                              const sc = [...currentProp.scale] as Vec3;
                                              sc[i] = n;
                                              updateProp({ scale: sc });
                                            }
                                          }}
                                        />
                                      </label>
                                    ))}
                                  </div>
                                  <label className="v2-studio-field">
                                    <span>{ui('关联产品参考图（仅记录）')}</span>
                                    <select
                                      value={
                                        currentProp.materialRef
                                          ? `${currentProp.materialRef.assetNodeId}|${currentProp.materialRef.mediaVersionId}`
                                          : ''
                                      }
                                      onChange={e => {
                                        const ref = record?.personMaterials?.find(
                                          m => `${m.assetNodeId}|${m.mediaVersionId}` === e.target.value
                                        );
                                        updateProp({
                                          materialRef: ref
                                            ? {
                                                assetNodeId: ref.assetNodeId,
                                                mediaVersionId: ref.mediaVersionId,
                                                sha256: ref.sha256
                                              }
                                            : null
                                        });
                                      }}
                                    >
                                      <option value="">{ui('不绑定参考图')}</option>
                                      {record?.personMaterials?.map(m => (
                                        <option
                                          key={`${m.assetNodeId}|${m.mediaVersionId}`}
                                          value={`${m.assetNodeId}|${m.mediaVersionId}`}
                                          disabled={!m.available}
                                        >
                                          {m.name}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                </div>
                              </details>
                            </>
                          );
                        })()}
                      </div>
                    </>
                  )}

                  {canEditPose && (
                    <div className="v2-studio-section">
                      <StudioPoseControls
                        owner={owner}
                        adapter={adapter}
                        pose={scene.version === 3 ? currentPerson!.pose : poseOf(scene)}
                        onChange={changePose}
                        onBuiltin={chooseBuiltin}
                        joint={joint}
                        onJoint={setJoint}
                        editing={poseEditing}
                        onEditing={v => {
                          setSelected('subject');
                          setMode(m => (m === 'scale' ? 'translate' : m));
                          setPoseEditing(v);
                        }}
                        disabled={busy || contentLocked || Boolean(fatal) || overCapacity}
                        onPending={setPosePending}
                      />
                    </div>
                  )}
                </>
              )}

              {/* TAB 2: CAMERA & FRAMING */}
              {activeTab === 'camera' && (
                <>
                  <div className="v2-studio-section">
                    <div className="v2-studio-section-title">{ui('画面比例')}</div>
                    <div className="v2-chip-grid">
                      {ratioOptions.map(r => (
                        <button
                          type="button"
                          key={r}
                          className={'v2-chip' + (scene.ratio === r ? ' is-active' : '')}
                          onClick={() => change(s => ({ ...s, ratio: r }))}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="v2-studio-section">
                    <div className="v2-studio-section-title">{ui('快速机位')}</div>
                    <div className="v2-chip-grid">
                      {cameraPresets.map(p => (
                        <button
                          type="button"
                          key={p.key}
                          className="v2-chip"
                          onClick={() => applyCameraPreset(p.key)}
                        >
                          {ui(p.label)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="v2-studio-section">
                    <div className="v2-studio-section-title">
                      <span>{ui('镜头焦距')}</span>
                      <span className="v2-muted">{scene.camera.focalLengthMm ?? 35} mm</span>
                    </div>
                    <input
                      className="v2-studio-range"
                      type="range"
                      min={18}
                      max={135}
                      value={scene.camera.focalLengthMm ?? 35}
                      onChange={e =>
                        change(s => ({ ...s, camera: { ...s.camera, focalLengthMm: Number(e.target.value) } }))
                      }
                    />
                    <div className="v2-chip-grid">
                      {lensPresets.map(mm => (
                        <button
                          type="button"
                          key={mm}
                          className={'v2-chip' + ((scene.camera.focalLengthMm ?? 35) === mm ? ' is-active' : '')}
                          onClick={() => change(s => ({ ...s, camera: { ...s.camera, focalLengthMm: mm } }))}
                        >
                          {mm}mm
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="v2-studio-section">
                    <label className="v2-studio-toggle">
                      <span>{ui('相机始终锁定朝向主体')}</span>
                      <input
                        type="checkbox"
                        checked={scene.camera.aim === 'target'}
                        onChange={e => cameraAim(e.target.checked)}
                      />
                    </label>
                    <details>
                      <summary className="v2-muted" style={{ cursor: 'pointer', fontSize: 11.5 }}>
                        {scene.camera.aim === 'free' ? ui('相机精确坐标与旋转') : ui('相机精确坐标')}
                      </summary>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                        <div className="v2-studio-xyz">
                          {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                            <label key={axis}>
                              {ui('位置 {axis}', { axis })}
                              <input
                                type="number"
                                step="0.1"
                                value={Number(scene.camera.position[i].toFixed(2))}
                                onChange={e => {
                                  const n = e.target.valueAsNumber;
                                  if (Number.isFinite(n)) {
                                    change(s => {
                                      const pos = [...s.camera.position] as Vec3;
                                      pos[i] = n;
                                      return { ...s, camera: { ...s.camera, position: pos } };
                                    });
                                  }
                                }}
                              />
                            </label>
                          ))}
                        </div>
                        <div className="v2-studio-xyz">
                          {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                            <label key={axis}>
                              {ui('目标焦点 {axis}', { axis })}
                              <input
                                type="number"
                                step="any"
                                value={Number(scene.target[i].toFixed(2))}
                                onChange={e => {
                                  const n = e.target.valueAsNumber;
                                  if (Number.isFinite(n)) {
                                    change(s => {
                                      const target = [...s.target] as Vec3;
                                      target[i] = n;
                                      return { ...s, target };
                                    });
                                  }
                                }}
                              />
                            </label>
                          ))}
                        </div>
                        {scene.camera.aim === 'free' && (
                          <div className="v2-studio-xyz">
                            {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                              <label key={axis}>
                                {ui('旋转 {axis}', { axis })}
                                <input
                                  type="number"
                                  min={-360}
                                  max={360}
                                  step="1"
                                  value={Number(scene.camera.rotation[i].toFixed(1))}
                                  onChange={e => {
                                    const n = e.target.valueAsNumber;
                                    if (Number.isFinite(n) && n >= -360 && n <= 360) {
                                      change(s => {
                                        const rot = [...s.camera.rotation] as Vec3;
                                        rot[i] = n;
                                        return { ...s, camera: { ...s.camera, rotation: rot } };
                                      });
                                    }
                                  }}
                                />
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    </details>
                  </div>
                </>
              )}

              {/* TAB 3: LIGHTING & BACKDROP */}
              {activeTab === 'lighting' && (
                <>
                  <div className="v2-studio-section">
                    <div className="v2-studio-section-title">
                      <span>{ui('背景色')}</span>
                      <input
                        type="color"
                        aria-label={ui('自定义背景色')}
                        style={{ width: 30, height: 24, padding: 1 }}
                        value={scene.backdrop.color}
                        onChange={e => change(s => ({ ...s, backdrop: { ...s.backdrop, color: e.target.value } }))}
                      />
                    </div>
                    <div className="v2-swatch-row">
                      {backdropSwatches.map(sw => (
                        <button
                          type="button"
                          key={sw.color}
                          title={ui(sw.label)}
                          className={'v2-swatch' + (scene.backdrop.color.toLowerCase() === sw.color ? ' is-active' : '')}
                          style={{ background: sw.color }}
                          onClick={() => change(s => ({ ...s, backdrop: { ...s.backdrop, color: sw.color } }))}
                        />
                      ))}
                    </div>
                    <label className="v2-studio-toggle">
                      <span>{ui('显示纯色背景')}</span>
                      <input
                        type="checkbox"
                        checked={scene.backdrop.show}
                        onChange={e =>
                          change(s => ({ ...s, backdrop: { ...s.backdrop, show: e.target.checked } }))
                        }
                      />
                    </label>
                    <label className="v2-studio-toggle">
                      <span>{ui('地面显示')}</span>
                      <input
                        type="checkbox"
                        checked={scene.backdrop.ground}
                        onChange={e =>
                          change(s => ({ ...s, backdrop: { ...s.backdrop, ground: e.target.checked } }))
                        }
                      />
                    </label>
                  </div>

                  <div className="v2-studio-section">
                    <div className="v2-studio-section-title">
                      <span>{ui('主灯光强度')}</span>
                      <span className="v2-muted">{Math.round(scene.light.power)}</span>
                    </div>
                    <input
                      className="v2-studio-range"
                      type="range"
                      min={0}
                      max={2000}
                      step={10}
                      value={scene.light.power}
                      onChange={e =>
                        change(s => ({ ...s, light: { ...s.light, power: Number(e.target.value) } }))
                      }
                    />
                    <div className="v2-studio-section-title">
                      <span>{ui('环境光强度')}</span>
                      <span className="v2-muted">{scene.ambient.toFixed(2)}</span>
                    </div>
                    <input
                      className="v2-studio-range"
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      value={scene.ambient}
                      onChange={e => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n)) change(s => ({ ...s, ambient: n }));
                      }}
                    />
                    <label className="v2-studio-toggle">
                      <span>{ui('主灯锁定朝向主体')}</span>
                      <input
                        type="checkbox"
                        checked={scene.light.aim === 'target'}
                        onChange={e => lightAim(e.target.checked)}
                      />
                    </label>
                    <button
                      type="button"
                      style={{ fontSize: 12 }}
                      onClick={() => {
                        setPoseEditing(false);
                        setSelected('light');
                        setMode('translate');
                      }}
                    >
                      <Move size={13} /> {ui('在场景中拖拽灯光位置')}
                    </button>
                  </div>

                  {uiDetails(
                    React,
                    {
                      studioId,
                      sceneRevision: record?.sceneRevision,
                      graphRevision: record?.graphRevision,
                      ...(fatal ? { error: { code: 'STUDIO_VIEW_FAILED', message: fatal } } : {})
                    },
                    '技术详情'
                  )}
                </>
              )}
            </fieldset>
          </aside>
        </div>

        {/* Clean Slim Footer */}
        <footer className="v2-studio-foot">
          <div role="status" aria-live="polite" className="v2-muted">
            {status}
            {publication ? ` · ${publication}` : ''}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {busy && (
              <button type="button" style={{ minHeight: 28, fontSize: 12 }} onClick={() => abort.current?.abort()}>
                {ui('取消导出')}
              </button>
            )}
            {(uncertain || partial) && (
              <button type="button" className="v2-primary" style={{ minHeight: 28, fontSize: 12 }} onClick={() => void action('retry')}>
                {ui('查询导出回执')}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
