import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  applyNodeChanges,
  useReactFlow,
  useNodesInitialized,
  MarkerType,
  SelectionMode,
  type Node,
  type NodeChange,
  type EdgeChange,
  type Connection
} from '@xyflow/react';
import {
  Image as ImageIcon,
  Film,
  FileText,
  FolderOpen,
  Download,
  Box,
  Undo2,
  Redo2,
  Maximize,
  LayoutGrid,
  MousePointer2,
  Hand,
  X,
  Check,
  Loader2,
  Trash2,
  Copy,
  Sparkles,
  HardDrive
} from 'lucide-react';

import {
  ui,
  useUiLocale,
  uiErrorSummary,
  uiError,
  uiDetails,
  localeStore
} from '../shared/ui-locale.mjs';
import { KIND_LABELS, ROLE_LABELS, validateConnection } from '../shared/core.mjs';
import {
  beginCanvasDrag,
  canvasDragContext,
  hasCanvasDragIntent,
  updateCanvasDrag,
  projectCanvasDrag,
  finishCanvasDrag,
  sameCanvasDragContext,
  isCanvasDragTarget,
  createCanvasMoveBarrier,
  shouldCancelCanvasDrag,
  reconcileCanvasSelection,
  applyCanvasSelectionChanges
} from '../shared/canvas-drag.mjs';
import {
  findFreePosition,
  chooseImportPosition,
  arrangeNodes
} from '../shared/free-position.mjs';
import {
  beginGroupConnection,
  groupConnection,
  groupDisconnection,
  deletionPreview,
  confirmDeletion
} from '../shared/group-actions.mjs';
import {
  quickActions,
  quickTarget,
  resolveQuickTarget,
  NATIVE_CONTEXT_SELECTOR
} from '../shared/quick-actions.mjs';
import { disabled as disabledShortcuts, actionForEvent } from '../shared/shortcuts.mjs';
import { historyTarget } from '../shared/history-actions.mjs';
import {
  shouldClearCommandIdAfterRejection,
  mergePendingGenerations
} from './command-guard';

import {
  clearTaskDrafts,
  subscribeTaskDrafts,
  getTaskDrafts,
  discardTaskFields
} from '../src/task-drafts';
import { BatchMaterialImport } from '../src/BatchMaterialImport';
import { ResultFileButton } from '../src/ResultFileButton';
import { ApiSettings } from '../src/ApiSettings';
import type { StudioAdapter } from '../src/StudioAdapter';
import { StudioModalV2 } from './components/StudioModalV2';
import { OriginalTasks } from '../src/OriginalTasks';
import { ShortcutSettings } from '../src/ShortcutSettings';
import { CompositionPanel } from '../src/CompositionPanel';
import { TaskVideoOrder } from '../src/TaskVideoOrder';
import { CanvasMenu, QuickMenu, type CanvasPoint, type CanvasAction } from '../src/CanvasMenu';
import { RelationEditor } from '../src/RelationEditor';
import { GenerationInspector } from '../src/Nodes';

import { api, unwrap, uid, roleLabel, type Any } from './api';
import { TopBar } from './components/TopBar';
import { HomeView } from './components/HomeView';
import { CanvasNodeCard, V2Media } from './components/CanvasNodeCard';
import { LibTvDock } from './components/LibTvDock';
import { AgentHubModal } from './components/AgentHubModal';
import { SetupCenterModal } from './components/SetupCenterModal';
import { PillEdge } from './components/PillEdge';
import { planEntrance, createEnterRegistry, registerEntrance, enterStep, enterClass } from './canvas-enter';

const labels = KIND_LABELS as Record<string, string>;
const roles = ROLE_LABELS as Record<string, string>;
const nodeTypes = { canvas: CanvasNodeCard };
const edgeTypes = { v2pill: PillEdge };

const studioAdapter: StudioAdapter = {
  poseReceipt: q => unwrap(api.studioPoseReceipt(q)),
  listPoses: q => unwrap(api.studioPoseList(q)),
  savePoses: q => unwrap(api.studioPoseAdd(q)),
  failStudioRender: q => unwrap(api.studioRenderFailed(q)),
  onChange: cb => api.onGraphChange(cb),
  readStudio: q => unwrap(api.studioRead(q)),
  applyStudio: q => unwrap(api.studioApply(q)),
  undoStudio: q => unwrap(api.studioUndo(q)),
  publishStudioPng: q => unwrap(api.studioPublish(q))
};

export function App() {
  const language = useUiLocale(React);
  const flow = useReactFlow();
  const initialized = useNodesInitialized();

  // Language sync between renderer and main (sync persisted locale to main on startup)
  useEffect(() => {
    void api.uiLanguage?.({ language: localeStore.getSnapshot() });
    return api.onUiLanguageChanged?.((lang: string) => localeStore.setLanguage(lang));
  }, []);

  // Theme A (dark LibTV) / Theme B (light Lovart)
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('aicg.ui.theme.v1') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('aicg.ui.theme.v1', theme);
    } catch {}
    void api.uiTheme?.({ theme });
  }, [theme]);

  const toggleTheme = () => setTheme(t => (t === 'dark' ? 'light' : 'dark'));

  // View & modals
  const [home, setHome] = useState(true);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupTab, setSetupTab] = useState<'engines' | 'agent' | 'general'>('engines');
  const [legacyApiSettings, setLegacyApiSettings] = useState(false);
  const [agentHubOpen, setAgentHubOpen] = useState(false);
  const [shortcutSettings, setShortcutSettings] = useState(false);
  const [shortcutPrefs, setShortcutPrefs] = useState<Any>({
    status: 'loading',
    revision: 0,
    platform: 'win32',
    bindings: disabledShortcuts()
  });
  const [modal, setModal] = useState<string | null>(null);
  const [sideDrawer, setSideDrawer] = useState(false);
  const [inspectorTab, setInspectorTab] = useState('versions');
  const [inspectorTarget, setInspectorTarget] = useState<Any | null>(null);
  const [dockHiddenFor, setDockHiddenFor] = useState<string | null>(null);

  // Graph & canvas states
  const [state, setState] = useState<Any | null>(null);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [selection, setSelectionState] = useState<string[]>([]);
  const selectionRef = useRef<string[]>([]);
  selectionRef.current = selection;
  const setSelection = useCallback((next: string[] | ((old: string[]) => string[])) => {
    if (typeof next === 'function') {
      const value = next(selectionRef.current);
      selectionRef.current = value;
      setSelectionState(value);
    } else {
      selectionRef.current = next;
      setSelectionState(next);
    }
  }, []);
  const [edgeIds, setEdgeIds] = useState<string[]>([]);
  const [canvasTool, setCanvasTool] = useState<'select' | 'pan'>('select');
  const [role] = useState('reference');
  const [pendingConnect, setPendingConnect] = useState<Any | null>(null);
  const [deletePreview, setDeletePreview] = useState<Any | null>(null);
  const [canvasMenu, setCanvasMenu] = useState<{ screen: CanvasPoint; position: CanvasPoint } | null>(null);
  const [quickMenu, setQuickMenu] = useState<Any | null>(null);
  const [inline, setInline] = useState<Any | null>(null);
  const [editor, setEditor] = useState<Any | null>(null);
  const [stage, setStage] = useState<Any | null>(null);
  const [relocate, setRelocate] = useState<string | null>(null);
  const [viewer, setViewer] = useState<Any | null>(null);
  const [materialBatchJob, setMaterialBatchJob] = useState<Any | null>(null);
  const [studioRenderRequest, setStudioRenderRequest] = useState<Any | null>(null);
  const [studioHasDraft, setStudioHasDraft] = useState(false);
  const [compositionDraftNode, setCompositionDraftNode] = useState<string | null>(null);
  const [contextOrder, setContextOrder] = useState<string[]>([]);
  const [backups, setBackups] = useState<Any[]>([]);
  const [restored, setRestored] = useState<Any | null>(null);
  const [activity, setActivity] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [draftContextRevision, setDraftContextRevision] = useState(0);
  const [navigationVersion, setNavigationVersion] = useState(0);
  const [homeInputDraft, setHomeInputDraft] = useState(false);

  // Refs & safety guards
  const current = useRef<Any | null>(null);
  const enterRef = useRef(createEnterRegistry());
  const lock = useRef(false);
  const draft = useRef(false);
  const apiSettingsDraft = useRef(false);
  const studioDraft = useRef(false);
  const c5Draft = useRef(false);
  const positionDraft = useRef(false);
  const cardDrafts = useRef(new Set<string>());
  const inlineDraftNode = useRef<string | null>(null);
  const commandId = useRef<string | null>(null);
  const saveId = useRef<string | null>(null);
  const canvasRoot = useRef<HTMLDivElement>(null);
  const importPosition = useRef<CanvasPoint | null>(null);
  const materialBatchAnchor = useRef<CanvasPoint>({ x: 0, y: 0 });
  const drag = useRef<Any | null>(null);
  const connected = useRef(false);
  const canvasDrag = useRef<Any | null>(null);
  const canvasBoxSelection = useRef<Any | null>(null);
  const dragSuppressed = useRef(false);
  const dragOriginAllowed = useRef<boolean | null>(null);
  const moveBarrier = useRef(createCanvasMoveBarrier());
  const initialFocus = useRef(false);
  const shortcutHeld = useRef(new Set<string>());
  const pendingNavigation = useRef<Any | null>(null);
  const navigationSerial = useRef(0);
  const latestNavigationRevision = useRef(-1);
  const appReportSerial = useRef(0);
  const appReportTail = useRef(Promise.resolve());
  const handlers = useRef<Any>({});
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((text: string, error = false) => {
    setToastMsg({ text, error });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), error ? 5200 : 3200);
  }, []);

  const syncDraftFlag = useCallback(() => {
    api.draft(
      apiSettingsDraft.current ||
        positionDraft.current ||
        studioDraft.current ||
        c5Draft.current ||
        draft.current ||
        cardDrafts.current.size > 0
    );
  }, []);

  const localBusy = activity !== null;
  const busy = localBusy || Boolean(state?.strictMerge?.locked);
  const inlineDirty = Boolean(inline && inline.text !== inline.original);

  useEffect(() => {
    setDockHiddenFor(null);
  }, [selection[0]]);

  // Reset homeInputDraft whenever leaving HomeView so MCP project switching is never blocked by stale home draft
  useEffect(() => {
    if (!home && !state?.needsProject) {
      setHomeInputDraft(false);
    }
  }, [home, state?.needsProject]);

  // Prune any orphaned task drafts when nodes are deleted so viewDraft can never deadlock
  useEffect(() => {
    const g = state?.graph;
    if (!g) return;
    const liveIds = new Set((g.nodes ?? []).map((n: Any) => n.id));
    let changed = false;
    for (const key of [...cardDrafts.current]) {
      if (key.startsWith('task-input:')) {
        const nid = key.slice('task-input:'.length);
        if (!liveIds.has(nid)) {
          cardDrafts.current.delete(key);
          changed = true;
        }
      }
    }
    const staleKeys = getTaskDrafts()
      .filter(d => d.projectId === g.projectId && d.graphId === g.graphId && !liveIds.has(d.nodeId))
      .map(d => d.key);
    if (staleKeys.length) {
      discardTaskFields(staleKeys);
      changed = true;
    }
    if (changed) {
      syncDraftFlag();
      setDraftContextRevision(x => x + 1);
    }
  }, [state?.graph?.projectId, state?.graph?.graphId, state?.graph?.revision, syncDraftFlag]);

  // Clear side-drawer rename draft when drawer closes or inspected node changes
  useEffect(() => {
    if (modal !== 'text-edit' && draft.current) {
      draft.current = false;
      syncDraftFlag();
    }
  }, [sideDrawer, inspectorTarget?.id, selection[0], modal, syncDraftFlag]);

  // Open model settings event listener (from reused subpanels)
  useEffect(() => {
    const fn = () => {
      setSetupTab('engines');
      setSetupOpen(true);
    };
    window.addEventListener('open-model-settings', fn);
    return () => window.removeEventListener('open-model-settings', fn);
  }, []);

  // Load shortcuts
  useEffect(() => {
    api.shortcutsRead().then((r: Any) => {
      if (r.ok) setShortcutPrefs(r.value);
    });
  }, []);

  // Navigation guard (keeps MCP app navigation contract)
  const navigationBlocked = (
    view: string,
    projectId: string | null,
    graphId: string | null,
    forceLeave = false
  ) => {
    const s = current.current;
    const g = s?.graph;
    const leaves =
      forceLeave || view === 'home' || projectId !== g?.projectId || graphId !== g?.graphId;
    if (
      leaves &&
      (apiSettingsDraft.current ||
        stage ||
        positionDraft.current ||
        studioDraft.current ||
        c5Draft.current ||
        draft.current ||
        cardDrafts.current.size > 0 ||
        inlineDirty ||
        canvasDrag.current?.phase === 'dragging' ||
        moveBarrier.current.busy())
    ) {
      return true;
    }
    return (
      view === 'canvas' &&
      Boolean(
        document
          .querySelector<HTMLInputElement>('.workbench-home input[name="projectName"]')
          ?.value.trim()
      )
    );
  };
  const navigationBlockedRef = useRef(navigationBlocked);
  navigationBlockedRef.current = navigationBlocked;

  const reportBlockedNav = useRef<(n: Any) => void>(() => {});
  reportBlockedNav.current = (n: Any) => {
    const s = current.current;
    if (!s || s.readOnly || s.loadError || (!s.graph && !s.needsProject)) return;
    const view = home || s.needsProject ? 'home' : 'canvas';
    const serial = ++appReportSerial.current;
    const value = {
      view,
      projectId: s.graph?.projectId ?? null,
      graphId: s.graph?.graphId ?? null,
      navigationRequestId: n.requestId,
      navigationBlocked: true,
      hasUnsubmittedHomeDraft:
        view === 'home' &&
        Boolean(
          document
            .querySelector<HTMLInputElement>('.workbench-home input[name="projectName"]')
            ?.value.trim()
        )
    };
    appReportTail.current = appReportTail.current
      .catch(() => {})
      .then(async () => {
        if (serial === appReportSerial.current) await api.appContextReport(value);
      })
      .catch(() => {});
  };

  useEffect(() => {
    const onInput = (ev: Event) => {
      const target = ev.target as HTMLInputElement | null;
      if (target?.matches?.('.workbench-home input[name="projectName"]')) {
        setHomeInputDraft(Boolean(target.value.trim()));
      }
    };
    document.addEventListener('input', onInput, true);
    return () => document.removeEventListener('input', onInput, true);
  }, []);

  const handleEdgeChanges = useCallback((changes: EdgeChange[]) => {
    setEdgeIds(old => {
      const next = new Set(old);
      for (const c of changes) {
        if (c.type === 'select') {
          if (c.selected) next.add(c.id);
          else next.delete(c.id);
        }
      }
      return reconcileCanvasSelection(old, [...next]);
    });
  }, []);

  useEffect(() => {
    setNodes(ns =>
      ns.every(n => Boolean(n.selected) === selection.includes(n.id))
        ? ns
        : ns.map(n => ({ ...n, selected: selection.includes(n.id) }))
    );
  }, [selection]);

  const apply = useCallback(
    (rawState: Any) => {
      const s = mergePendingGenerations(rawState, current.current);
      if (
        !s.contextChanged &&
        s.graph &&
        current.current?.graph &&
        s.graph.revision < current.current.graph.revision
      ) {
        return;
      }
      const activeDrag = canvasDrag.current;
      const previousGraph = current.current?.graph ?? null;
      const preview = projectCanvasDrag(activeDrag, s);
      if (activeDrag && !preview) {
        canvasDrag.current = null;
        positionDraft.current = false;
        if (activeDrag.phase === 'dragging') {
          dragSuppressed.current = true;
          notify(ui('画布已更新，本次拖拽已取消'), true);
          syncDraftFlag();
        }
      }
      if (s.contextChanged) {
        setInspectorTarget(null);
        selectionRef.current = [];
        setSelection([]);
        setEdgeIds([]);
        setModal(null);
        setRestored(null);
        setInline(null);
        setCompositionDraftNode(null);
        setAgentHubOpen(false);
        commandId.current = null;
        cardDrafts.current.clear();
        clearTaskDrafts();
        draft.current = false;
        c5Draft.current = false;
        studioDraft.current = false;
        setStudioHasDraft(false);
        syncDraftFlag();
      }
      current.current = s;
      setState(s);
      if (s.graph) {
        const enterNow = Date.now();
        registerEntrance(
          enterRef.current,
          s.contextChanged ? planEntrance(null, null) : planEntrance(previousGraph, s.graph),
          enterNow
        );
        const activeSelection = s.contextChanged ? [] : selectionRef.current;
        setNodes(prev => {
          const prevById = new Map(prev.map(x => [x.id, x]));
          return s.graph.nodes.map((n: Any) => {
            const old = prevById.get(n.id);
            return {
              id: n.id,
              type: 'canvas',
              className: enterClass(enterStep(enterRef.current.nodes, n.id, enterNow)),
              position: preview?.[n.id] ?? n.position,
              ...(old?.measured ? { measured: old.measured } : {}),
              dragging: Boolean(preview?.[n.id] && activeDrag?.phase === 'dragging'),
              selected: activeSelection.includes(n.id),
              data: {
                node: n,
                graph: s.graph,
                contentLocked: Boolean(s.strictMerge?.locked) || s.readOnly,
                rootLabel: s.rootLabel,
                composition: s.c5?.compositions?.[n.id],
                locations: s.c5?.compositions?.[n.id]?.locations,
                anyEncoding: Boolean(s.c5?.active),
                hasAnyDraft:
                  studioDraft.current ||
                  c5Draft.current ||
                  draft.current ||
                  cardDrafts.current.size > 0,
                hasCardDraft: cardDrafts.current.has('task-input:' + n.id),
                projectDirty: s.dirty,
                startComposition: (id: string, rebind: boolean) =>
                  handlers.current.startComposition(id, rebind),
                cancelComposition: (id: string) => handlers.current.cancelComposition(id),
                saveComposition: (id: string, vid: string) =>
                  handlers.current.saveComposition(id, vid),
                revealComposition: (id: string, vid: string) =>
                  handlers.current.revealComposition(id, vid),
                inspectComposition: (id: string) => {
                  setInspectorTarget(null);
                  selectionRef.current = [id];
                  setSelection([id]);
                  setSideDrawer(true);
                },
                videoProgress: s.videoExecution?.progress?.[n.payload.latestRunId],
                pendingGeneration: s.pendingGenerations?.[n.id] ?? null,
                inline: handlers.current.inline?.nodeId === n.id ? handlers.current.inline : null,
                hasDraft: handlers.current.hasDraft,
                busy: handlers.current.busy,
                openPrompt: (id: string) => handlers.current.openPrompt(id),
                openQuickMenu: (e: any) => handlers.current.quickMenu(n.id, e),
                inspect: (tab: string) => handlers.current.inspect(n.id, tab),
                editText: (id: string) => handlers.current.editText(id),
                extractFirstFrame: (id: string) => handlers.current.extractFirstFrame(id),
                view: (...args: any[]) => handlers.current.view(...args),
                notify: (msg: string, isErr = false) => handlers.current.notify(msg, isErr),
                changePrompt: (text: string) => handlers.current.changePrompt(text),
                cancelPrompt: () => handlers.current.cancelPrompt(),
                confirmPrompt: () => handlers.current.confirmPrompt(),
                action: (o: Any) => handlers.current.command(o),
                queryRun: (id: string) => handlers.current.queryRun(id),
                markDraft: (id: string, v: boolean) => handlers.current.markCardDraft(id, v),
                issue: (() => {
                  const mid = n.kind.startsWith('generate.')
                    ? s.graph.results?.[n.payload.previewResultId ?? n.payload.selectedResultId]?.mediaVersionId
                    : n.payload.mediaVersionId;
                  return mid ? s.mediaIssues?.find((i: Any) => i.mediaVersionId === mid) : undefined;
                })()
              }
            };
          });
        });
      }
    },
    [notify, syncDraftFlag]
  );
  const applyRef = useRef(apply);
  applyRef.current = apply;

  // MCP remote navigation listener
  useEffect(() => {
    let disposed = false;
    const off = api.onWorkbenchNavigation?.(async (n: Any) => {
      if (
        !n ||
        typeof n.requestId !== 'string' ||
        !['home', 'canvas'].includes(n.view) ||
        !Number.isSafeInteger(n.appContextRevision) ||
        n.appContextRevision < latestNavigationRevision.current
      ) {
        return;
      }
      if (pendingNavigation.current?.requestId === n.requestId) return;
      latestNavigationRevision.current = n.appContextRevision;
      const serial = ++navigationSerial.current;
      pendingNavigation.current = { ...n, ackSent: false };
      if (navigationBlockedRef.current(n.view, n.projectId, n.graphId)) {
        pendingNavigation.current = null;
        reportBlockedNav.current(n);
        notify(ui('请先应用或取消当前未提交草稿，再切换项目'), true);
        return;
      }
      try {
        const res = await api.read();
        if (disposed || serial !== navigationSerial.current) return;
        if (!res.ok) throw Object.assign(new Error(res.error.message), { code: res.error.code });
        const s = res.value;
        const prev = current.current;
        const changed = Boolean(
          s.contextChanged ||
            (prev &&
              (prev.graph?.projectId !== s.graph?.projectId ||
                prev.graph?.graphId !== s.graph?.graphId ||
                prev.libraryId !== s.libraryId))
        );
        applyRef.current(changed ? { ...s, contextChanged: true } : s);
        setHome(n.view === 'home');
        setNavigationVersion(v => v + 1);
      } catch (e: any) {
        if (!disposed && serial === navigationSerial.current) {
          pendingNavigation.current = null;
          notify(ui(e.message ?? '切换失败'), true);
        }
      }
    });
    return () => {
      disposed = true;
      navigationSerial.current++;
      appReportSerial.current++;
      off?.();
    };
  }, [notify]);

  // Report current app view/project to main process (for MCP)
  useEffect(() => {
    const serial = ++appReportSerial.current;
    if (!state || state.readOnly || state.loadError || (!state.graph && !state.needsProject)) return;
    const view = home || state.needsProject ? 'home' : 'canvas';
    const p = state.graph?.projectId ?? null;
    const g = state.graph?.graphId ?? null;
    const n = pendingNavigation.current;
    const matches =
      n &&
      !n.ackSent &&
      n.view === view &&
      (view === 'canvas'
        ? p === n.projectId && g === n.graphId
        : (n.projectId === null || p === n.projectId) && (n.graphId === null || g === n.graphId));
    const value = {
      view,
      projectId: p,
      graphId: g,
      navigationRequestId: matches ? n.requestId : null,
      hasUnsubmittedHomeDraft: view === 'home' && homeInputDraft
    };
    appReportTail.current = appReportTail.current
      .catch(() => {})
      .then(async () => {
        if (serial !== appReportSerial.current) return;
        if (matches) n.ackSent = true;
        await api.appContextReport(value);
      })
      .catch(() => {});
  }, [
    home,
    state?.graph?.projectId,
    state?.graph?.graphId,
    state?.needsProject,
    state?.readOnly,
    state?.loadError?.code,
    navigationVersion,
    homeInputDraft
  ]);

  // Task runner & graph command runner
  const task = async (
    fn: () => Promise<any>,
    success?: string,
    internalMove = false,
    label = ui('正在处理…')
  ) => {
    if (!internalMove) {
      if (canvasDrag.current?.phase === 'dragging') {
        notify(ui('请先放开鼠标完成拖拽'), true);
        return null;
      }
      if (moveBarrier.current.busy()) {
        const res = await moveBarrier.current.settle();
        if (!res) return null;
      }
    }
    if (lock.current) return null;
    lock.current = true;
    setActivity(label);
    try {
      const res = await fn();
      if (res?.state) applyRef.current(res.state);
      if (success) notify(success);
      return res;
    } catch (e: any) {
      notify(ui(e.message ?? '操作未完成'), true);
      return null;
    } finally {
      lock.current = false;
      setActivity(null);
    }
  };

  const command = async (operation: Any, success?: string, expectedContext?: Any) =>
    task(
      async () => {
        const s = current.current;
        if (expectedContext && !sameCanvasDragContext(expectedContext, s)) {
          throw Object.assign(new Error(ui('画布已更新，本次移动未提交')), { code: 'CANVAS_MOVE_STALE' });
        }
        if (!s?.graph) throw new Error(ui('项目尚未读取'));
        if (
          operation.type === 'run.cancel' &&
          s.graph.runs[operation.runId]?.mode?.startsWith('byteplus-')
        ) {
          await unwrap(
            api.byteplusStop({
              operationId: s.graph.runs[operation.runId].snapshot.capability.operationId
            })
          );
        }
        if (commandId.current) {
          const old = await unwrap(api.queryCommand(commandId.current));
          if (old.status !== 'not-found') {
            commandId.current = null;
            applyRef.current(await unwrap(api.read()));
            throw Object.assign(new Error(ui('已同步上一条操作状态，请重试')), {
              code: 'COMMAND_RECONCILED'
            });
          }
          throw Object.assign(new Error(ui('上一条操作状态未知，未自动重发')), {
            code: 'COMMAND_UNCERTAIN'
          });
        }
        const id = uid('cmd');
        commandId.current = id;
        const response = await api.command({
          commandVersion: 1,
          commandId: id,
          projectId: s.graph.projectId,
          graphId: s.graph.graphId,
          expectedRevision: s.graph.revision,
          operation
        });
        if (response.ok) {
          commandId.current = null;
          return response.value;
        }
        const old = await unwrap(api.queryCommand(id)).catch(() => ({ status: 'unknown' }));
        if (shouldClearCommandIdAfterRejection(old.status)) commandId.current = null;
        if (response.error.code === 'REVISION_CONFLICT') {
          applyRef.current(await unwrap(api.read()));
        }
        throw Object.assign(new Error(response.error.message), { code: response.error.code });
      },
      success,
      Boolean(expectedContext),
      operation.type === 'run.start' ? ui('正在准备生成…') : ui('正在更新画布…')
    );

  // Sync handlers
  handlers.current.command = command;
  handlers.current.queryRun = (id: string) => task(() => unwrap(api.queryRun(id)), ui('已查询任务状态'));
  handlers.current.markCardDraft = (id: string, v: boolean) => {
    if (v) cardDrafts.current.add(id);
    else cardDrafts.current.delete(id);
    syncDraftFlag();
    setDraftContextRevision(x => x + 1);
  };

  // Subscribe task drafts
  useEffect(
    () =>
      subscribeTaskDrafts(() => {
        const g = current.current?.graph;
        for (const key of [...cardDrafts.current]) {
          if (key.startsWith('task-input:')) cardDrafts.current.delete(key);
        }
        if (g) {
          const liveIds = new Set((g.nodes ?? []).map((n: Any) => n.id));
          for (const row of getTaskDrafts()) {
            if (row.projectId === g.projectId && row.graphId === g.graphId && liveIds.has(row.nodeId)) {
              cardDrafts.current.add('task-input:' + row.nodeId);
            }
          }
        }
        setDraftContextRevision(x => x + 1);
        syncDraftFlag();
        setNodes(ns =>
          ns.map(n => ({
            ...n,
            data: {
              ...n.data,
              hasCardDraft: cardDrafts.current.has('task-input:' + n.id),
              hasAnyDraft:
                studioDraft.current ||
                c5Draft.current ||
                draft.current ||
                cardDrafts.current.size > 0
            }
          }))
        );
      }),
    [syncDraftFlag]
  );

  // Initial read & graph change listeners
  useEffect(() => {
    void task(
      async () => {
        const s = await unwrap(api.read());
        applyRef.current(s);
        if (s.readOnly) setBackups(await unwrap(api.listBackups()).catch(() => []));
        return s;
      },
      undefined,
      false,
      ui('正在读取工作台…')
    );
  }, []);

  useEffect(() => {
    const stop = api.onGraphChange?.(() => {
      unwrap(api.read())
        .then(s => applyRef.current(s))
        .catch(() => {});
    });
    const onC5 = () => {
      unwrap(api.read())
        .then(s => applyRef.current(s))
        .catch(() => {});
    };
    const onHomeReq = () => {
      if (navigationBlockedRef.current('home', null, null)) {
        notify(ui('请先应用或取消当前未提交草稿'), true);
        return;
      }
      navigationSerial.current++;
      pendingNavigation.current = null;
      setHome(true);
    };
    window.addEventListener('c5-state-changed', onC5);
    window.addEventListener('aicg-home-request', onHomeReq);
    return () => {
      stop?.();
      window.removeEventListener('c5-state-changed', onC5);
      window.removeEventListener('aicg-home-request', onHomeReq);
    };
  }, [notify]);

  // Poll during active video / merge runs
  useEffect(() => {
    if (
      !state?.activeRunCount &&
      !state?.pendingMockCallbacks &&
      !state?.c5?.active &&
      !state?.strictMerge?.locked
    ) {
      return;
    }
    let disposed = false;
    const timer = setInterval(async () => {
      try {
        const s = await unwrap(api.read());
        if (!disposed) applyRef.current(s);
      } catch {}
    }, 350);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [
    state?.activeRunCount,
    state?.pendingMockCallbacks,
    state?.c5?.active,
    state?.strictMerge?.locked
  ]);

  // Background polling for async provider tasks whose Prompt Dock was closed or deselected (V1.2.2 2.3)
  const pendingAsyncKey = (Object.entries(state?.pendingGenerations ?? {}) as [string, Any][])
    .filter(([, p]) => p?.operationId && (p.phase === 'polling' || p.phase === 'downloading'))
    .map(([id, p]) => `${id}:${p.operationId}:${p.provider ?? ''}`)
    .sort()
    .join('|');
  useEffect(() => {
    if (!pendingAsyncKey || !api.apiUiRecover) return;
    let disposed = false;
    let inFlight = false;
    const pollOne = async () => {
      if (disposed || inFlight) return;
      const cur = current.current;
      const g = cur?.graph;
      if (
        !g ||
        cur.readOnly ||
        studioDraft.current ||
        c5Draft.current ||
        draft.current ||
        cardDrafts.current.size > 0
      ) {
        return;
      }
      const activeDockNode = selectionRef.current.length === 1 && dockHiddenFor !== selectionRef.current[0] ? selectionRef.current[0] : null;
      const targets = (Object.entries(cur.pendingGenerations ?? {}) as [string, Any][]).filter(
        ([nodeId, p]) =>
          nodeId !== activeDockNode &&
          p?.operationId &&
          (p.phase === 'polling' || p.phase === 'downloading')
      );
      if (!targets.length) return;
      inFlight = true;
      try {
        for (const [nodeId, p] of targets as [string, Any][]) {
          if (disposed) break;
          const latest = current.current?.graph;
          if (!latest || latest.projectId !== g.projectId || latest.graphId !== g.graphId) break;
          try {
            await api.apiUiRecover({
              target: {
                projectId: latest.projectId,
                graphId: latest.graphId,
                nodeId,
                expectedRevision: latest.revision
              },
              operationId: p.operationId
            });
          } catch {}
        }
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(() => {
      void pollOne();
    }, 7000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [pendingAsyncKey, dockHiddenFor]);

  // Studio render bridge from MCP
  useEffect(() => {
    if (!api.onStudioRenderRequest) return;
    const receive = (q: Any) => {
      const s = current.current;
      const g = s?.graph;
      if (
        !g ||
        q.owner.libraryId !== s.libraryId ||
        q.owner.copyId !== s.copyId ||
        q.owner.projectId !== g.projectId ||
        q.owner.graphId !== g.graphId ||
        navigationBlockedRef.current('canvas', g.projectId, g.graphId)
      ) {
        void api.studioRenderFailed({ requestId: q.requestId, code: 'STUDIO_RENDER_SCOPE' });
        return;
      }
      setStudioRenderRequest(q);
      setModal('studio');
    };
    const off = api.onStudioRenderRequest(receive);
    void api.studioRenderPending().then((r: Any) => {
      if (r.ok && r.value) receive(r.value);
    });
    return off;
  }, []);

  // Initial fitView
  useEffect(() => {
    if (!initialized || initialFocus.current || !current.current?.graph) return;
    initialFocus.current = true;
    flow.fitView({ padding: 0.22, maxZoom: 0.95 });
  }, [initialized, flow]);

  // Context report to MCP
  const nodeBoundsKey = nodes
    .map(n => `${n.id}:${n.measured?.width ?? 0}:${n.measured?.height ?? 0}`)
    .join('|');
  useEffect(() => {
    if (!state?.graph) return;
    const g = state.graph;
    const nodeBounds = flow
      .getNodes()
      .filter(
        n =>
          g.nodes.some((x: Any) => x.id === n.id) &&
          Number.isFinite(n.measured?.width) &&
          Number.isFinite(n.measured?.height) &&
          n.measured!.width! > 0 &&
          n.measured!.height! > 0
      )
      .map(n => ({ id: n.id, width: n.measured!.width, height: n.measured!.height }));
    const selected = selection.filter(id => g.nodes.some((n: Any) => n.id === id));
    api
      .contextReport({
        projectId: g.projectId,
        graphId: g.graphId,
        nodeBounds,
        nodeBoundsRevision: g.revision,
        selectedNodeIds: selected,
        selectedEdgeIds: edgeIds.filter(id => g.edges.some((e: Any) => e.id === id)),
        focusNodeId: selected[0] ?? null,
        explicitOrder: contextOrder.filter(id => selected.includes(id)),
        draftNodeIds: [
          ...new Set(
            [...cardDrafts.current]
              .map(id => id.replace(/^(?:task-input:|video-input:)/, ''))
              .concat(compositionDraftNode ? [compositionDraftNode] : [])
          )
        ],
        hasDraft:
          inlineDirty ||
          studioDraft.current ||
          c5Draft.current ||
          draft.current ||
          cardDrafts.current.size > 0
      })
      .catch(() => {});
  }, [
    state?.graph?.projectId,
    state?.graph?.revision,
    selection.join('|'),
    edgeIds.join('|'),
    contextOrder.join('|'),
    compositionDraftNode,
    inline?.text,
    editor?.text,
    nodeBoundsKey,
    draftContextRevision,
    inlineDirty
  ]);

  // Inline prompt & text editor handlers
  const openPrompt = (id: string, preserveSelection = false) => {
    if (inlineDirty && inline!.nodeId !== id) {
      notify(ui('请先确认或取消当前提示词草稿'), true);
      return;
    }
    const n = current.current?.graph?.nodes.find((n: Any) => n.id === id);
    if (!n) return;
    if (!preserveSelection) {
      setInspectorTarget(null);
      setSelection([id]);
    }
    const text = current.current!.graph.textVersions[n.payload.inlineTextVersionId]?.text ?? '';
    setInline(old => (old?.nodeId === id ? old : { nodeId: id, text, original: text }));
  };
  const cancelPrompt = () => {
    setInline(null);
    if (inlineDraftNode.current) cardDrafts.current.delete(inlineDraftNode.current);
    inlineDraftNode.current = null;
    syncDraftFlag();
  };
  const confirmPrompt = async () => {
    if (!inline) return;
    const n = current.current!.graph.nodes.find((n: Any) => n.id === inline.nodeId);
    if (!n) {
      notify(ui('原卡片已删除'), true);
      return;
    }
    const r = await command(
      { type: 'generation.configure', nodeId: n.id, text: inline.text, promptMode: n.payload.promptMode },
      ui('提示词已更新')
    );
    if (r) cancelPrompt();
  };
  const openEditor = (n: Any) => {
    if (!['text', 'prompt'].includes(n.kind)) return;
    const text = current.current!.graph.textVersions[n.payload.currentTextVersionId]?.text ?? '';
    setEditor({ id: n.id, text, original: text });
    draft.current = false;
    setModal('editor');
  };
  const viewMedia = async (nodeId: string, resultId: string | null, mid: string) => {
    if (resultId) {
      const g = current.current?.graph;
      const targetNode = g?.nodes?.find((x: Any) => x.id === nodeId);
      const targetRes = g?.results?.[resultId];
      const alreadyViewed = Boolean(targetRes?.viewedAt && targetNode?.payload?.previewResultId === resultId);
      if (!alreadyViewed) {
        const r = await command({ type: 'result.view', nodeId, resultId });
        if (!r) return;
      }
    }
    setViewer({ nodeId, resultId, mid });
    setModal('media-view');
  };

  handlers.current.inline = inline;
  handlers.current.hasDraft = inlineDirty;
  handlers.current.busy = busy;
  handlers.current.openPrompt = openPrompt;
  handlers.current.changePrompt = (text: string) => setInline((v: Any) => (v ? { ...v, text } : v));
  handlers.current.cancelPrompt = cancelPrompt;
  handlers.current.confirmPrompt = confirmPrompt;
  handlers.current.inspect = (id: string, tab: string) => {
    setInspectorTarget(null);
    setSelection([id]);
    setInspectorTab(tab);
    setSideDrawer(true);
  };
  handlers.current.editText = (id: string) =>
    openEditor(current.current!.graph.nodes.find((n: Any) => n.id === id));
  handlers.current.extractFirstFrame = async (nodeId: string) => {
    const st = current.current;
    if (!st?.graph) return;
    if (studioDraft.current || c5Draft.current || draft.current || cardDrafts.current.size) {
      notify(ui('请先应用或取消未提交草稿'), true);
      return;
    }
    await task(async () => {
      const r = await unwrap(
        api.extractFirstFrame({
          projectId: st.graph.projectId,
          graphId: st.graph.graphId,
          nodeId,
          expectedRevision: st.graph.revision,
          requestId: uid('frame0')
        })
      );
      if (r?.nodeId) {
        selectionRef.current = [r.nodeId];
        setSelection([r.nodeId]);
      }
      return r;
    }, ui('已提取第 0 帧为图片节点'));
  };
  handlers.current.view = viewMedia;
  handlers.current.notify = notify;

  useEffect(() => {
    if (inlineDraftNode.current) cardDrafts.current.delete(inlineDraftNode.current);
    inlineDraftNode.current = inlineDirty ? inline!.nodeId : null;
    if (inlineDraftNode.current) cardDrafts.current.add(inlineDraftNode.current);
    syncDraftFlag();
    setNodes(ns =>
      ns.map(n => ({
        ...n,
        data: { ...n.data, inline: inline?.nodeId === n.id ? inline : null, hasDraft: inlineDirty, busy }
      }))
    );
  }, [inline, inlineDirty, busy, syncDraftFlag]);

  // Composition handlers
  const startComposition = async (nodeId: string, rebind = false) => {
    if (studioDraft.current || c5Draft.current || draft.current || cardDrafts.current.size) {
      notify(ui('请先应用或取消未提交草稿'), true);
      return;
    }
    if (rebind && !(await command({ type: 'composition.rebind', nodeId }, ui('已更新成片来源')))) return;
    await task(
      async () => {
        const st = current.current!;
        const requestId = uid('render');
        try {
          return await unwrap(
            api.compositionStart({ requestId, nodeId, expectedRevision: st.graph.revision })
          );
        } catch (e) {
          const jobs = await unwrap(api.c5Status()).catch(() => []);
          const old = jobs.find((j: Any) => j.requestId === requestId);
          if (old) return { state: await unwrap(api.read()), job: old };
          throw e;
        }
      },
      ui('已开始合成成片，完成后记得手动保存项目')
    );
  };
  handlers.current.startComposition = startComposition;
  handlers.current.cancelComposition = (id: string) =>
    task(async () => {
      await unwrap(api.c5Cancel(id));
      return { state: await unwrap(api.read()) };
    }, ui('已取消合成'));
  handlers.current.saveComposition = (nodeId: string, versionId: string) =>
    task(async () => {
      const r = await unwrap(api.compositionSaveAs({ nodeId, versionId }));
      notify(r.cancelled ? ui('已取消另存') : ui('成片已导出：{path}', { path: r.path }));
      return { ...r, state: await unwrap(api.read()) };
    });
  handlers.current.revealComposition = (nodeId: string, versionId: string) =>
    task(() => unwrap(api.compositionReveal({ nodeId, versionId })), ui('已打开成片所在文件夹'));

  // Project & workspace actions
  const workspaceChange = (operation: Any) =>
    task(
      () =>
        unwrap(
          api.workspaceChange({
            commandId: uid('cmd'),
            expectedRevision: current.current!.workspace.revision,
            operation
          })
        ),
      ui('项目更新已应用')
    );

  const switchProject = (id: string) => {
    navigationSerial.current++;
    pendingNavigation.current = null;
    initialFocus.current = false;
    return task(() => unwrap(api.workspaceSelect(id)), ui('已切换项目'), false, ui('正在打开项目…'));
  };

  // Manual save
  const save = async () => {
    if (studioDraft.current || c5Draft.current || draft.current || cardDrafts.current.size) {
      const hasTaskDraft = [...cardDrafts.current].some(k => k.startsWith('task-input:'));
      notify(
        hasTaskDraft
          ? ui('有分镜卡片存在未保存的微调，请先点击底部创作栏「仅保存」或「重置」')
          : ui('请先处理当前未提交草稿后再手动保存'),
        true
      );
      return;
    }
    if (saveId.current) {
      await task(async () => {
        const r = await unwrap(api.querySave(saveId.current));
        if (r.status === 'committed') {
          applyRef.current(await unwrap(api.read()));
          saveId.current = null;
          return r;
        }
        if (r.status === 'failed') {
          saveId.current = null;
          throw Error(ui('原保存失败，请重试'));
        }
        throw Error(ui('原保存状态未知，请稍后再试'));
      });
      return;
    }
    const id = uid('save');
    saveId.current = id;
    const r = await task(
      () => unwrap(api.save({ operationId: id, expectedRevision: current.current!.graph.revision })),
      undefined,
      false,
      ui('正在保存项目…')
    );
    if (r) {
      saveId.current = null;
      notify(ui('项目已保存（版本 v{rev}）', { rev: r.capturedRevision }));
    } else {
      const s = await unwrap(api.querySave(id)).catch(() => ({ status: 'unknown' }));
      if (['not-found', 'failed'].includes(s.status)) saveId.current = null;
    }
  };

  // Canvas helpers: locate, freePosition, create, arrange, import, undo/redo, drag, menus
  const locate = (n: Any) => {
    setInspectorTarget(null);
    setSelection([n.id]);
    setDockHiddenFor(null);
    setNodes(ns => ns.map(x => ({ ...x, selected: x.id === n.id })));
    flow.fitView({ nodes: [{ id: n.id }], padding: 0.55, maxZoom: 1, duration: 180 });
  };

  const freePosition = (kind: string, payload: Any = {}) => {
    const anchor = flow.screenToFlowPosition({
      x: window.innerWidth * 0.36,
      y: Math.max(150, window.innerHeight * 0.28)
    });
    const existing = current.current?.graph?.nodes ?? [];
    const measured = Object.fromEntries(flow.getNodes().map(n => [n.id, n.measured]));
    const pos = findFreePosition(anchor, existing, measured, kind, payload);
    if (!pos) notify(ui('当前视野空间不足，请平移画布后再创建'), true);
    return pos;
  };

  const create = async (kind: string, position?: CanvasPoint, keepViewport = false) => {
    const p = position ?? freePosition(kind);
    if (!p) return;
    if (keepViewport) initialFocus.current = true;
    const r = await command(
      {
        type: 'node.create',
        kind,
        label: labels[kind],
        namePolicy: 'unique-auto',
        position: p,
        ...(['text', 'prompt'].includes(kind) ? { text: '' } : {})
      },
      ui('已创建新卡片')
    );
    if (r) {
      setSelection(r.createdIds);
      if (!keepViewport) {
        setTimeout(
          () => flow.fitView({ nodes: r.createdIds.map((id: string) => ({ id })), padding: 0.7, maxZoom: 1 }),
          80
        );
      }
      if (['text', 'prompt'].includes(kind)) {
        const n = r.state.graph.nodes.find((n: Any) => n.id === r.createdIds[0]);
        if (n) openEditor(n);
      }
    }
  };

  const arrange = async () => {
    try {
      const g = current.current?.graph;
      if (!g) return;
      const ids = selection.length ? selection : g.nodes.map((n: Any) => n.id);
      const byId = Object.fromEntries(flow.getNodes().map(n => [n.id, n.measured]));
      const moves = arrangeNodes(g, ids, {
        measurements: { projectId: g.projectId, graphId: g.graphId, graphRevision: g.revision, byId }
      });
      if (moves.length) void command({ type: 'node.move', moves }, ui('已整齐排列画布卡片'));
      else notify(ui('画布卡片已整齐排列'));
    } catch (e: any) {
      notify(ui(e.message ?? '排列失败'), true);
    }
  };

  const openMaterialBatch = async (position: CanvasPoint | null = null, dropped = false) => {
    const g = current.current?.graph;
    if (!g) return;
    materialBatchAnchor.current =
      position ??
      flow.screenToFlowPosition({ x: window.innerWidth * 0.36, y: Math.max(150, window.innerHeight * 0.28) });
    const target = { projectId: g.projectId, graphId: g.graphId };
    const result = await task(
      () => unwrap(dropped ? api.batchImportDrop(target) : api.batchImportChoose(target)),
      undefined,
      false,
      ui('正在读取本地素材…')
    );
    if (result) {
      setMaterialBatchJob(result);
      setModal('material-batch');
    }
  };

  const openImport = async (mid: string | null = null, position: CanvasPoint | null = null, dropped = false) => {
    if (!mid) {
      await openMaterialBatch(position, dropped);
      return;
    }
    setRelocate(mid);
    importPosition.current = position;
    const r = await task(() => unwrap(dropped ? api.chooseDroppedImport() : api.chooseImport()));
    if (r) {
      setStage(r);
      setModal('import');
    } else {
      setRelocate(null);
      importPosition.current = null;
    }
  };

  const historyAction = async (direction: 'undo' | 'redo') => {
    if (studioDraft.current || c5Draft.current || draft.current || cardDrafts.current.size) {
      notify(ui('请先保存或重置未提交草稿后再撤销/重做'), true);
      return;
    }
    const target = historyTarget(current.current?.graph?.operations, direction);
    if (!target) {
      notify(direction === 'undo' ? ui('没有可撤销的操作') : ui('没有可重做的操作'));
      return;
    }
    await command(
      { type: 'undo', targetCommandId: target },
      direction === 'undo' ? ui('已撤销上一步') : ui('已重做')
    );
  };

  // Drag & Selection
  const clearCanvasDrag = () => {
    canvasDrag.current = null;
    dragOriginAllowed.current = null;
    positionDraft.current = false;
    syncDraftFlag();
  };
  const cancelCanvasDrag = () => {
    if (canvasDrag.current?.phase !== 'dragging') return;
    clearCanvasDrag();
    dragSuppressed.current = true;
    if (current.current) applyRef.current(current.current);
  };
  useEffect(() => {
    const cancel = () => handlers.current.cancelCanvasDrag?.();
    window.addEventListener('blur', cancel);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      window.removeEventListener('pointercancel', cancel);
    };
  }, []);
  handlers.current.cancelCanvasDrag = cancelCanvasDrag;
  const commitCanvasMove = (session: Any, flowNodes: Any[] = [], event: any = null) => {
    const result = finishCanvasDrag(session, current.current, flowNodes, event);
    if (result.status !== 'ready') {
      clearCanvasDrag();
      if (result.status === 'unchanged') {
        setNodes(ns => {
          const snapshot = current.current;
          if (!snapshot || !projectCanvasDrag(session, snapshot)) return ns;
          return ns.map(n => {
            const position = snapshot.graph.nodes.find((x: Any) => x.id === n.id)?.position;
            return position ? { ...n, position: { ...position }, dragging: false } : n;
          });
        });
        return;
      }
      if (result.status === 'conflict') notify(ui('画布已更新，本次拖拽未提交'), true);
      if (current.current) applyRef.current(current.current);
      return;
    }
    canvasDrag.current = result.session;
    positionDraft.current = false;
    syncDraftFlag();
    const pending = result.session;
    void moveBarrier.current
      .run(async () => {
        const receipt = await command(result.operation!, undefined, result.context);
        if (!receipt) {
          if (canvasDrag.current === pending) canvasDrag.current = null;
          const fresh = await unwrap(api.read()).catch(() => current.current);
          if (fresh) applyRef.current(fresh);
        }
        return receipt;
      })
      .finally(() => {
        if (canvasDrag.current === pending) canvasDrag.current = null;
      });
  };
  const onCanvasDragStart = (event: any, node: Node, moved: Node[]) => {
    if (
      lock.current ||
      moveBarrier.current.busy() ||
      !(dragOriginAllowed.current ?? isCanvasDragTarget(event.target))
    ) {
      dragSuppressed.current = true;
      return;
    }
    dragSuppressed.current = false;
    canvasDrag.current = beginCanvasDrag(current.current, moved?.length ? moved : [node], event);
    positionDraft.current = Boolean(canvasDrag.current);
    if (positionDraft.current) api.draft(true);
  };
  const onCanvasDrag = (_e: any, node: Node, moved: Node[]) => {
    if (!dragSuppressed.current && canvasDrag.current?.phase === 'dragging') {
      canvasDrag.current = updateCanvasDrag(canvasDrag.current, moved?.length ? moved : [node]);
    }
  };
  const onCanvasDragStop = (event: any, node: Node, moved: Node[]) => {
    dragOriginAllowed.current = null;
    if (dragSuppressed.current) {
      dragSuppressed.current = false;
      clearCanvasDrag();
      if (current.current) applyRef.current(current.current);
      return;
    }
    if (canvasDrag.current?.phase === 'dragging') {
      commitCanvasMove(canvasDrag.current, moved?.length ? moved : [node], event);
    }
  };
  const canvasMouseCapture = (event: React.MouseEvent) => {
    const target = event.target as Element;
    canvasBoxSelection.current =
      event.button === 0 && canvasTool === 'select' && !pendingConnect && target.matches('.react-flow__pane')
        ? {
            context: canvasDragContext(current.current),
            pointer: { x: event.clientX, y: event.clientY },
            start: flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false })
          }
        : null;
    dragOriginAllowed.current = target.closest('.react-flow__node')
      ? event.button === 0 && isCanvasDragTarget(target)
      : null;
    if (!target.closest('.react-flow__node')) return;
    if (!isCanvasDragTarget(target)) {
      const interactive = target.closest(
        'button,input,textarea,select,video,audio,summary,a[href],[contenteditable],[role="slider"],.v2-port'
      );
      interactive?.classList.add('nodrag');
      return;
    }
    if (event.button === 0 && (lock.current || moveBarrier.current.busy())) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.button === 0 && !canvasDrag.current) {
      dragSuppressed.current = false;
    }
  };
  const finishCanvasBoxSelection = (event: any) => {
    const gesture = canvasBoxSelection.current;
    canvasBoxSelection.current = null;
    const snap = current.current;
    if (!gesture || !snap || !sameCanvasDragContext(gesture.context, snap) || !hasCanvasDragIntent(gesture.pointer, { x: event.clientX, y: event.clientY })) {
      return;
    }
    const end = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
    const rect = {
      x: Math.min(gesture.start.x, end.x),
      y: Math.min(gesture.start.y, end.y),
      width: Math.abs(end.x - gesture.start.x),
      height: Math.abs(end.y - gesture.start.y)
    };
    const allowed = new Set(snap.graph.nodes.map((n: Any) => n.id));
    const ids = flow
      .getIntersectingNodes(rect, false)
      .filter(n => allowed.has(n.id) && !n.hidden && n.selectable !== false)
      .map(n => n.id);
    const idSet = new Set(ids);
    const edges = flow
      .getEdges()
      .filter(e => e.selectable !== false && (idSet.has(e.source) || idSet.has(e.target)))
      .map(e => e.id);
    setSelection(old => reconcileCanvasSelection(old, ids));
    setEdgeIds(old => reconcileCanvasSelection(old, edges));
  };
  const onNodesChange = (changes: NodeChange[]) => {
    if (changes.some(c => c.type === 'select')) {
      setSelection(old => {
        const next = applyCanvasSelectionChanges(old, changes);
        selectionRef.current = next;
        return next;
      });
    }
    const positions = changes.filter((c: any) => c.type === 'position' && c.position) as any[];
    if (dragSuppressed.current || (!canvasDrag.current && (lock.current || moveBarrier.current.busy()))) {
      setNodes(ns => applyNodeChanges(changes.filter(c => c.type !== 'position'), ns));
      return;
    }
    setNodes(ns => applyNodeChanges(changes, ns));
    if (canvasDrag.current?.phase === 'dragging') {
      canvasDrag.current = updateCanvasDrag(canvasDrag.current, positions);
      return;
    }
    const end = positions.filter(c => c.dragging === false);
    if (end.length && !canvasDrag.current) {
      const session = beginCanvasDrag(current.current, end);
      if (session) commitCanvasMove(session, end);
    }
  };

  // Connections & Menus
  const defaults = (c: Connection) => {
    const g = current.current!.graph;
    const t = g.nodes.find((n: Any) => n.id === c.target);
    const p = t?.ports.find((p: Any) => p.id === c.targetHandle);
    return {
      sourceNodeId: c.source,
      sourcePortId: c.sourceHandle,
      targetNodeId: c.target,
      targetPortId: c.targetHandle,
      role: p?.key === 'reference' ? role : p?.key === 'producer' ? 'candidate' : p?.key ?? 'reference',
      inputOrder: g.edges
        .filter((e: Any) => e.target.portId === c.targetHandle)
        .reduce((m: number, e: Any) => Math.max(m, e.inputOrder + 1), 0)
    };
  };
  const onConnect = (c: Connection) => {
    connected.current = true;
    void command({ type: 'edge.connect', ...defaults(c) }, ui('已连接素材，底部创作栏将自动同步'));
  };

  const showQuickMenu = (kind: string, id: string, screen: CanvasPoint) => {
    if (busy || lock.current || modal || setupOpen || agentHubOpen) return;
    const g = current.current?.graph;
    if (!g) return;
    const target = quickTarget(g, kind, id, selection);
    const item = (kind === 'edge' ? g.edges : g.nodes).find((x: Any) => x.id === id);
    if (!item || !quickActions(g, target).length) return;
    setCanvasMenu(null);
    const title =
      target.nodeIds.length > 1
        ? ui('{count} 张卡片', { count: target.nodeIds.length })
        : kind === 'node'
          ? `${item.humanCode} · ${item.label}`
          : roleLabel(item.role);
    setQuickMenu({ screen, target, title });
  };
  handlers.current.quickMenu = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    showQuickMenu('node', id, { x: r.left, y: r.bottom });
  };

  const showDelete = (ids: string[], edges: string[] = []) => {
    try {
      setDeletePreview(deletionPreview(current.current, ids, edges));
      setModal('delete');
    } catch (e: any) {
      notify(ui(e.message ?? '无法删除'), true);
    }
  };

  const finishGroupConnection = async (targetId: string) => {
    const session = pendingConnect;
    if (!session) return;
    setPendingConnect(null);
    try {
      const disconnect = session.mode === 'disconnect';
      const op = disconnect
        ? groupDisconnection(current.current, session, targetId)
        : groupConnection(current.current, session, targetId, session.role);
      await command(op, disconnect ? ui('已解除引用') : ui('已批量连接到目标分镜'));
    } catch (e: any) {
      notify(ui(e.message ?? '连接失败'), true);
    }
  };

  const performQuickAction = async (target: Any, action: string, inspector = false) => {
    const g = current.current?.graph;
    let item: Any;
    try {
      item = resolveQuickTarget(g, target, action, { inspector });
    } catch (e: any) {
      setQuickMenu(null);
      notify(ui(e.message ?? '操作不可用'), true);
      return;
    }
    setQuickMenu(null);
    const ids = target.nodeIds?.length ? target.nodeIds : [item.id];
    if (action === 'prompt') return openPrompt(item.id, true);
    if (action === 'text') return openEditor(item);
    if (['rename', 'replace', 'uses', 'inputs', 'inspect', 'composition'].includes(action)) {
      if (action === 'composition' && target.kind === 'edge' && item.target?.nodeId) {
        setInspectorTarget({ kind: 'node', id: item.target.nodeId });
      } else {
        setInspectorTarget({ kind: target.kind, id: item.id });
      }
      setInspectorTab(action === 'inputs' ? 'inputs' : 'versions');
      setSideDrawer(true);
      return;
    }
    if (action === 'clone') {
      await command({ type: 'node.clone', nodeIds: ids }, ui('已复制 {count} 张卡片', { count: ids.length }));
      return;
    }
    if (action === 'connectTo' || action === 'disconnectTo') {
      try {
        const disconnect = action === 'disconnectTo';
        setPendingConnect({
          ...beginGroupConnection(current.current, ids),
          role,
          mode: disconnect ? 'disconnect' : 'connect'
        });
        notify(disconnect ? ui('请点击要解除引用的目标分镜') : ui('请点击要连接的目标分镜'));
      } catch (e: any) {
        notify(ui(e.message), true);
      }
      return;
    }
    if (action === 'remove') return showDelete(ids);
    if (action === 'disconnect') {
      const r = await command({
        type: 'relation.remove',
        edgeId: item.id,
        targetNodeId: item.target.nodeId
      }, ui('已断开连线'));
      if (r) setEdgeIds(old => old.filter(id => id !== item.id));
    }
  };

  // Keyboard shortcuts
  const captureShortcut = (e: React.KeyboardEvent) => {
    if (shortcutPrefs.status !== 'ready') return;
    const id = actionForEvent(e.nativeEvent, shortcutPrefs.bindings, {
      platform: shortcutPrefs.platform,
      blocked: Boolean(
        lock.current ||
          busy ||
          modal ||
          setupOpen ||
          agentHubOpen ||
          legacyApiSettings ||
          shortcutSettings ||
          quickMenu ||
          canvasMenu ||
          state?.readOnly ||
          document.querySelector('dialog[open]')
      )
    });
    if (!id || id === 'search') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    shortcutHeld.current.add(e.code || e.key);
    if (id === 'undo' || id === 'redo') void historyAction(id);
    else if (id === 'save') void save();
    else if (id === 'clone' && selection.length) {
      void command(
        { type: 'node.clone', nodeIds: selection },
        ui('已复制 {count} 张卡片', { count: selection.length })
      );
    } else if (id === 'editPrompt' && selection.length === 1) {
      const target = current.current?.graph?.nodes?.find((x: Any) => x.id === selection[0]);
      if (target?.kind?.startsWith('generate.')) openPrompt(target.id);
      else if (target && ['text', 'prompt'].includes(target.kind)) openEditor(target);
    }
    else if (id === 'remove' && (selection.length || edgeIds.length)) showDelete(selection, edgeIds);
    else if (id === 'newImage') void create('generate.image');
    else if (id === 'newVideo') void create('generate.video');
    else if (id === 'newText') void create('prompt');
    else if (id === 'fit') void flow.fitView({ padding: 0.22, maxZoom: 1, duration: 120 });
    else if (id === 'zoomIn') void flow.zoomIn({ duration: 100 });
    else if (id === 'zoomOut') void flow.zoomOut({ duration: 100 });
    else if (id === 'resetZoom') void flow.zoomTo(1, { duration: 100 });
  };

  const graph = state?.graph;
  const studioOwner =
    graph &&
    [state?.libraryId, state?.copyId, graph.projectId, graph.graphId].every(
      (v: unknown) => typeof v === 'string' && v.length > 0
    )
      ? { libraryId: state!.libraryId, copyId: state!.copyId, projectId: graph.projectId, graphId: graph.graphId }
      : null;

  const edges = useMemo(
    () =>
      (graph?.edges ?? []).map((e: Any) => {
        const baseRole = roleLabel(e.role) || ui(roles[e.role] ?? e.role);
        const enter = enterStep(enterRef.current.edges, e.id, Date.now());
        return {
          id: e.id,
          className: enterClass(enter),
          source: e.source.nodeId,
          target: e.target.nodeId,
          sourceHandle: e.source.portId,
          targetHandle: e.target.portId,
          selected: edgeIds.includes(e.id),
          label:
            e.relation === 'composition'
              ? ui('成片')
              : e.resolution === 'unresolved'
                ? ui('{role} · 待结果', { role: baseRole })
                : baseRole,
          type: 'v2pill',
          data: {
            variant:
              e.relation === 'composition'
                ? 'composition'
                : e.resolution === 'unresolved'
                  ? 'unresolved'
                  : 'normal',
            enter
          },
          markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15 },
          style: {
            opacity: selection.length
              ? selection.includes(e.source.nodeId) || selection.includes(e.target.nodeId)
                ? 1
                : 0.22
              : 0.9,
            stroke:
              e.resolution === 'unresolved'
                ? '#8A8A94'
                : theme === 'dark'
                  ? '#10B981'
                  : '#18181b',
            strokeWidth:
              selection.includes(e.source.nodeId) || selection.includes(e.target.nodeId) ? 2.4 : 1.8,
            strokeDasharray: e.resolution === 'unresolved' ? '5 4' : undefined
          }
        };
      }),
    [graph, edgeIds, selection, theme, language]
  );

  // Loading state
  if (!state) {
    return (
      <div className="v2-shell" style={{ alignItems: 'center', justifyContent: 'center', gap: 10 }}>
        <Loader2 size={24} className="v2-spin" />
        <span className="v2-muted">{ui('正在加载工作台…')}</span>
      </div>
    );
  }

  // Read-only diagnostic screen (preserves data-video-lock-recover trusted gesture)
  if (state.readOnly || (!graph && !state.needsProject)) {
    const isOccupied = ['PROJECT_BUSY', 'VIDEO_WORKER_LOCKED'].includes(state.loadError?.code);
    return (
      <div className="v2-shell" style={{ alignItems: 'center', justifyContent: 'center', padding: 32 }}>
        <div className="v2-modal is-compact" style={{ padding: 24, gap: 14 }}>
          <h2 style={{ fontSize: 18 }}>
            {isOccupied ? ui('项目正在另一个窗口中使用') : ui('项目已进入只读保护模式')}
          </h2>
          {isOccupied ? (
            <>
              <p className="v2-muted">{ui('请先关闭另一个打开的工作台窗口，原项目数据已安全保留。')}</p>
              {uiDetails(React, state.loadError)}
            </>
          ) : (
            uiError(React, state.loadError?.message, state.loadError?.code)
          )}
          {state.loadError?.code === 'VIDEO_WORKER_LOCKED' && state.videoExecution?.lock?.recoverable && (
            <button
              type="button"
              className="v2-primary"
              data-video-lock-recover="true"
              data-lock-digest={state.videoExecution.lock.digest}
              onClick={() =>
                void task(
                  () => unwrap(api.videoLockRecover({ expectedDigest: state.videoExecution.lock.digest })),
                  ui('已恢复原记录（未重新生成）')
                )
              }
            >
              {ui('恢复原任务记录')}
            </button>
          )}
          {backups.map((b: Any) => (
            <button
              key={b.id}
              type="button"
              onClick={() =>
                void task(async () => {
                  const copy = await unwrap(api.restoreBackup(b.id));
                  return unwrap(api.openRestored(copy.id));
                })
              }
            >
              {ui('从备份 v{rev} 恢复到新副本', { rev: b.capturedRevision })}
            </button>
          ))}
          <button type="button" onClick={() => api.exit()}>
            {ui('退出工作台')}
          </button>
        </div>
      </div>
    );
  }

  const openBackupsModal = async () => {
    const r = await task(() => unwrap(api.listBackups()));
    if (r) {
      setBackups(r);
      setModal('storage');
    }
  };

  const openSetup = (t: 'engines' | 'agent' | 'general' = 'engines') => {
    setSetupTab(t);
    setSetupOpen(true);
  };

  // Shared modals rendered across Home & Canvas
  const sharedModals = (
    <>
      <SetupCenterModal
        open={setupOpen}
        initialTab={setupTab}
        theme={theme}
        state={state}
        onClose={() => setSetupOpen(false)}
        onTheme={setTheme}
        onOpenLegacyModels={() => setLegacyApiSettings(true)}
        onOpenShortcuts={() => {
          api.shortcutsRead().then((r: Any) => {
            if (r.ok) setShortcutPrefs(r.value);
          });
          setShortcutSettings(true);
        }}
        onOpenBackups={() => void openBackupsModal()}
        onBytePlusConnect={() => setLegacyApiSettings(true)}
        onNotify={notify}
      />
      <ApiSettings
        open={legacyApiSettings}
        graph={graph ?? null}
        onClose={() => setLegacyApiSettings(false)}
        onDraft={v => {
          apiSettingsDraft.current = v;
          syncDraftFlag();
        }}
      />
      {shortcutSettings && (
        <ShortcutSettings
          snapshot={shortcutPrefs}
          onChange={setShortcutPrefs}
          onClose={() => setShortcutSettings(false)}
        />
      )}
      {modal === 'storage' && (
        <div className="v2-overlay" onClick={() => setModal(null)}>
          <div className="v2-modal is-compact" onClick={e => e.stopPropagation()}>
            <header className="v2-modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <HardDrive size={17} />
                <h2>{ui('项目备份与恢复')}</h2>
              </div>
              <button type="button" className="v2-ghost" onClick={() => setModal(null)}>
                <X size={16} />
              </button>
            </header>
            <div className="v2-modal-body">
              <p className="v2-muted" style={{ fontSize: 12.5 }}>
                {ui('当前已保存版本 r{rev}。备份只打包已保存的内容，恢复时会新建独立副本，绝不覆盖原文件。', {
                  rev: state.libraryRevision
                })}
              </p>
              <button
                type="button"
                className="v2-primary"
                disabled={busy || (!state.commit && !(state.libraryRevision > 0))}
                onClick={async () => {
                  const r = await task(() => unwrap(api.backup()), ui('已创建完整备份'));
                  if (r) setBackups(await unwrap(api.listBackups()));
                }}
              >
                {ui('立即创建新备份')}
              </button>
              {backups.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {backups.map((b: Any) => (
                    <div
                      key={b.id}
                      className="v2-engine-card"
                      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px' }}
                    >
                      <span style={{ fontSize: 12.5 }}>{ui('备份 v{rev}', { rev: b.capturedRevision })}</span>
                      <button
                        type="button"
                        style={{ fontSize: 12 }}
                        disabled={busy}
                        onClick={async () => {
                          const r = await task(() => unwrap(api.restoreBackup(b.id)), ui('已恢复到新副本'));
                          if (r) {
                            setRestored(r);
                            setModal('restored');
                          }
                        }}
                      >
                        {ui('恢复到新副本')}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="v2-muted" style={{ fontSize: 12 }}>{ui('还没有历史备份。')}</p>
              )}
            </div>
          </div>
        </div>
      )}
      {modal === 'restored' && restored && (
        <div className="v2-overlay" onClick={() => setModal(null)}>
          <div className="v2-modal is-compact" onClick={e => e.stopPropagation()}>
            <header className="v2-modal-head">
              <h2>{ui('恢复副本已就绪')}</h2>
            </header>
            <div className="v2-modal-body">
              <p className="v2-muted" style={{ fontSize: 12.5 }}>
                {ui('已安全恢复至：{path}。原项目文件完全保留。', { path: restored.relativePath })}
              </p>
            </div>
            <footer className="v2-modal-foot">
              <button type="button" onClick={() => setModal(null)}>{ui('留在当前项目')}</button>
              <button
                type="button"
                className="v2-primary"
                disabled={busy || state.dirty}
                onClick={() => void task(() => unwrap(api.openRestored(restored.id)))}
              >
                {ui('打开恢复副本')}
              </button>
            </footer>
          </div>
        </div>
      )}
      {(toastMsg || busy) && (
        <div
          className={'v2-toast v2-toast-global' + (toastMsg?.error ? ' is-error' : '')}
          role={toastMsg?.error ? 'alert' : 'status'}
        >
          {busy ? <Loader2 size={14} className="v2-spin" /> : null}
          <span>
            {busy
              ? state.strictMerge?.locked
                ? ui('正在合并视频…')
                : activity
              : toastMsg?.text}
          </span>
        </div>
      )}
    </>
  );

  // Home View
  if (home || state.needsProject) {
    return (
      <>
        {sharedModals}
        <HomeView
          workspace={state.workspace}
          busy={busy}
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenProject={async id => {
            const r = await switchProject(id);
            if (r) setHome(false);
          }}
          onCreateProject={async name => {
            const id = uid('project');
            const r = await workspaceChange({ type: 'project-create', id, name, description: '' });
            if (!r) return null;
            const opened = await switchProject(id);
            if (opened) setHome(false);
            return opened;
          }}
          onOpenSettings={openSetup}
        />
      </>
    );
  }

  // Canvas View
  const chosen = graph.nodes.find(
    (n: Any) =>
      n.id === (inspectorTarget ? (inspectorTarget.kind === 'node' ? inspectorTarget.id : null) : selection[0])
  );
  const chosenEdge =
    inspectorTarget?.kind === 'edge'
      ? graph.edges.find((e: Any) => e.id === inspectorTarget.id) ?? null
      : null;
  const selectedGenNode =
    selection.length === 1
      ? graph.nodes.find((n: Any) => n.id === selection[0] && n.kind.startsWith('generate.'))
      : null;
  const taskDraftRows = getTaskDrafts().filter(
    d =>
      d.projectId === graph.projectId &&
      d.graphId === graph.graphId &&
      graph.nodes.some((n: Any) => n.id === d.nodeId)
  );

  const anyModalOpen = Boolean(
    modal || setupOpen || agentHubOpen || legacyApiSettings || shortcutSettings
  );

  return (
    <div className={'v2-shell' + (anyModalOpen ? ' has-modal' : '')}>
      {sharedModals}

      <AgentHubModal
        open={agentHubOpen}
        graph={graph}
        hasDraft={
          inlineDirty ||
          studioHasDraft ||
          c5Draft.current ||
          draft.current ||
          cardDrafts.current.size > 0
        }
        onClose={() => setAgentHubOpen(false)}
        onState={s => applyRef.current(s)}
        onOpenAgentSetup={() => openSetup('agent')}
      />

      <TopBar
        graph={graph}
        workspace={state.workspace}
        dirty={Boolean(state.dirty)}
        busy={busy}
        theme={theme}
        onHome={() => {
          if (navigationBlockedRef.current('home', null, null)) {
            notify(ui('请先保存或重置未提交草稿后再返回首页'), true);
            return;
          }
          navigationSerial.current++;
          pendingNavigation.current = null;
          setHome(true);
        }}
        onSwitchProject={id => void switchProject(id)}
        onSave={() => void save()}
        onToggleTheme={toggleTheme}
        onOpenSettings={openSetup}
        onOpenAgent={() => setAgentHubOpen(true)}
        onExit={() => api.exit()}
      />

      {/* Original BytePlus Tasks bar (only shows when active BytePlus tasks exist) */}
      <OriginalTasks
        jobs={state.byteplusJobs ?? []}
        history={Object.values(state.byteplusFactsByNode ?? {}).flat() as Any[]}
        graph={graph}
        onView={viewMedia}
        busy={busy}
        onRecover={id =>
          task(async () => {
            await unwrap(api.byteplusRecover({ operationId: id }));
            return { state: await unwrap(api.read()) };
          }, ui('已查询原任务状态'))
        }
        onAdmit={id =>
          task(
            () => unwrap(api.byteplusAdmit({ operationId: id, expectedRevision: graph.revision })),
            ui('已将结果加入画布，请手动保存')
          )
        }
        onStop={id => task(() => unwrap(api.byteplusStop({ operationId: id })))}
      />

      <div className="v2-workspace">
        <main
          className="v2-canvas-stage"
          aria-label={ui('创作画布')}
          data-shortcut-scope="canvas"
          onKeyDownCapture={captureShortcut}
        >
          {/* Floating Minimal Left Icon Rail */}
          <aside className="v2-float-rail" aria-label={ui('快捷工具')}>
            <button
              type="button"
              className="v2-rail-btn"
              disabled={busy}
              onClick={() => void openImport()}
              title={ui('导入本地图片 / 视频 / 音频素材')}
            >
              <FolderOpen size={17} />
              <small>{ui('导入')}</small>
            </button>
            <button
              type="button"
              className="v2-rail-btn"
              disabled={busy}
              onClick={() => void create('generate.image')}
              title={ui('新建图片创作框')}
            >
              <ImageIcon size={17} />
              <small>{ui('图片')}</small>
            </button>
            <button
              type="button"
              className="v2-rail-btn"
              disabled={busy}
              onClick={() => void create('generate.video')}
              title={ui('新建视频分镜框')}
            >
              <Film size={17} />
              <small>{ui('视频')}</small>
            </button>
            <button
              type="button"
              className="v2-rail-btn"
              disabled={busy}
              onClick={() => void create('prompt')}
              title={ui('新建脚本/文字卡片')}
            >
              <FileText size={17} />
              <small>{ui('文本')}</small>
            </button>
            <div className="v2-rail-sep" />
            <button
              type="button"
              className="v2-rail-btn"
              disabled={localBusy || studioHasDraft || cardDrafts.current.size > 0}
              onClick={() => setModal('studio')}
              title={ui('打开 3D 摄影棚摆拍')}
            >
              <Box size={17} />
              <small>{ui('摄影棚')}</small>
            </button>
          </aside>

          {/* Subtle Top-Center Floating Canvas Toolbar */}
          <div className="v2-canvas-pills">
            <button
              type="button"
              aria-pressed={canvasTool === 'select'}
              onClick={() => {
                setCanvasTool('select');
                setPendingConnect(null);
              }}
              title={ui('框选与移动')}
            >
              <MousePointer2 size={13} />
            </button>
            <button
              type="button"
              aria-pressed={canvasTool === 'pan'}
              onClick={() => {
                setCanvasTool('pan');
                setPendingConnect(null);
              }}
              title={ui('抓手平移画布')}
            >
              <Hand size={13} />
            </button>
            <div className="v2-pill-sep" />
            <button
              type="button"
              disabled={busy || !historyTarget(graph.operations, 'undo')}
              onClick={() => void historyAction('undo')}
              title={shortcutPrefs.platform === 'darwin' ? ui('撤销 (Cmd+Z)') : ui('撤销 (Ctrl+Z)')}
            >
              <Undo2 size={13} />
            </button>
            <button
              type="button"
              disabled={busy || !historyTarget(graph.operations, 'redo')}
              onClick={() => void historyAction('redo')}
              title={ui('重做')}
            >
              <Redo2 size={13} />
            </button>
            <div className="v2-pill-sep" />
            <button
              type="button"
              disabled={busy || !graph.nodes.length}
              onClick={() => void arrange()}
              title={ui('一键整齐排列')}
            >
              <LayoutGrid size={13} />
              <span>{ui('排列')}</span>
            </button>
            <button
              type="button"
              onClick={() => flow.fitView({ padding: 0.22, maxZoom: 1, duration: 150 })}
              title={ui('总览全部卡片')}
            >
              <Maximize size={13} />
            </button>
          </div>

          {/* Pending Group Connection Banner */}
          {pendingConnect && (
            <div
              className="v2-toast"
              style={{ top: 58, left: '50%', right: 'auto', transform: 'translateX(-50%)' }}
            >
              <span>
                {pendingConnect.mode === 'disconnect'
                  ? ui('已选 {count} 个素材，点击目标分镜卡片即可解除引用', {
                      count: pendingConnect.nodeIds.length
                    })
                  : ui('已选 {count} 个素材，点击目标分镜卡片即可批量连线', {
                      count: pendingConnect.nodeIds.length
                    })}
              </span>
              <button type="button" style={{ minHeight: 24, fontSize: 11.5 }} onClick={() => setPendingConnect(null)}>
                {ui('取消')}
              </button>
            </div>
          )}

          {/* Global toast is rendered in sharedModals above overlays */}

          {/* Uncommitted Task Draft Locator (only if dock is hidden or on another card) */}
          {taskDraftRows.length > 0 && (!selectedGenNode || !taskDraftRows.some(r => r.nodeId === selectedGenNode.id) || dockHiddenFor === selectedGenNode.id) && (
            <div
              className="v2-toast"
              style={{ top: 'auto', bottom: 20, right: 170, borderColor: 'rgba(245, 158, 11, 0.5)' }}
              role="status"
            >
              <Sparkles size={14} style={{ color: 'var(--v2-warn)' }} />
              <span>
                {ui('{items} 有未保存的微调', {
                  items: taskDraftRows
                    .map(r => graph.nodes.find((n: Any) => n.id === r.nodeId)?.humanCode ?? ui('任务'))
                    .join(', ')
                })}
              </span>
              <button
                type="button"
                style={{ minHeight: 24, fontSize: 11.5 }}
                onClick={() => {
                  const n = graph.nodes.find((x: Any) => x.id === taskDraftRows[0].nodeId);
                  if (n) locate(n);
                }}
              >
                {ui('去查看')}
              </button>
              <button
                type="button"
                className="v2-ghost"
                style={{ minHeight: 24, fontSize: 11.5 }}
                onClick={() => discardTaskFields(taskDraftRows.map(r => r.key))}
              >
                {ui('放弃')}
              </button>
            </div>
          )}

          {/* Task Video Merge Order Overlay */}
          <TaskVideoOrder
            key={[state.libraryId, state.copyId, graph.projectId, graph.graphId].join('|')}
            state={state}
            busy={busy || Boolean(state.c5?.active)}
            hasDraft={
              studioHasDraft ||
              c5Draft.current ||
              draft.current ||
              cardDrafts.current.size > 0
            }
            onChange={(taskNodeIds, ctx) =>
              command({ type: 'merge.tasks.set', taskNodeIds }, ui('选片顺序已更新，请手动保存'), ctx)
            }
            onOrder={setContextOrder}
          />

          {/* ReactFlow Canvas (MUST keep .flow-container class for preload file-drop security!) */}
          <div
            className="flow-container"
            ref={canvasRoot}
            tabIndex={0}
            role="region"
            aria-label={ui('创作画布')}
            onKeyDownCapture={event => {
              if (shouldCancelCanvasDrag(event.nativeEvent, canvasDrag.current)) {
                event.preventDefault();
                event.stopPropagation();
                cancelCanvasDrag();
              }
            }}
            onMouseDownCapture={canvasMouseCapture}
            onTouchStartCapture={event => {
              dragOriginAllowed.current = isCanvasDragTarget(event.target);
            }}
            onDragOver={e => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
              }
            }}
            onDrop={e => {
              if (!e.dataTransfer.types.includes('Files')) return;
              e.preventDefault();
              if (
                busy ||
                modal ||
                setupOpen ||
                agentHubOpen ||
                (e.target as Element).closest('.react-flow__node,.react-flow__edge')
              ) {
                return;
              }
              void openImport(null, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }), true);
            }}
          >
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={handleEdgeChanges}
              onConnect={onConnect}
              isValidConnection={c => {
                try {
                  validateConnection(current.current!.graph, defaults(c as Connection));
                  return true;
                } catch {
                  return false;
                }
              }}
              onConnectStart={(_e, p) => {
                drag.current = p;
                connected.current = false;
              }}
              onConnectEnd={e => {
                if (connected.current || !drag.current) return;
                const target = (e.target as HTMLElement)?.closest('[data-port-id]') as HTMLElement | null;
                if (!target) notify(ui('请把连线拖到卡片边缘的圆点端口上'), true);
              }}
              onNodeClick={(e, n) => {
                if (pendingConnect) {
                  e.preventDefault();
                  e.stopPropagation();
                  void finishGroupConnection(n.id);
                  return;
                }
                if (!(e.target as Element).closest(NATIVE_CONTEXT_SELECTOR)) {
                  setInspectorTarget(null);
                  if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
                    setDockHiddenFor(null);
                    setSelection(old => {
                      const next = old.length === 1 && old[0] === n.id ? old : [n.id];
                      selectionRef.current = next;
                      return next;
                    });
                  }
                }
              }}
              onNodeDoubleClick={(_e, n) => {
                const node = graph.nodes.find((x: Any) => x.id === n.id);
                if (!node) return;
                if (node.kind === 'compose.video') {
                  setSelection([node.id]);
                  setSideDrawer(true);
                } else if (['text', 'prompt'].includes(node.kind)) {
                  openEditor(node);
                } else if (node.kind.startsWith('generate.')) {
                  setDockHiddenFor(null);
                  setSelection([node.id]);
                }
              }}
              onNodeDragStart={onCanvasDragStart}
              onNodeDrag={onCanvasDrag}
              onNodeDragStop={onCanvasDragStop}
              onSelectionEnd={finishCanvasBoxSelection}
              onSelectionDragStart={(e, ns) => ns.length && onCanvasDragStart(e, ns[0], ns)}
              onSelectionDrag={(e, ns) => ns.length && onCanvasDrag(e, ns[0], ns)}
              onSelectionDragStop={(e, ns) => ns.length && onCanvasDragStop(e, ns[0], ns)}
              onNodeContextMenu={(e, n) => {
                if ((e.target as Element).closest(NATIVE_CONTEXT_SELECTOR)) return;
                e.preventDefault();
                showQuickMenu('node', n.id, { x: e.clientX, y: e.clientY });
              }}
              onEdgeContextMenu={(e, edge) => {
                e.preventDefault();
                showQuickMenu('edge', edge.id, { x: e.clientX, y: e.clientY });
              }}
              onPaneContextMenu={e => {
                e.preventDefault();
                if (busy || modal) return;
                setQuickMenu(null);
                setCanvasMenu({
                  screen: { x: e.clientX, y: e.clientY },
                  position: flow.screenToFlowPosition({ x: e.clientX, y: e.clientY })
                });
              }}
              onPaneClick={() => {
                if (pendingConnect) return;
                setQuickMenu(null);
                setCanvasMenu(null);
                setInspectorTarget(null);
                setSelection([]);
                setEdgeIds([]);
                setSideDrawer(false);
              }}
              panOnDrag={canvasTool === 'pan' ? [0, 1, 2] : [1, 2]}
              selectionOnDrag={canvasTool === 'select' && !pendingConnect}
              selectionMode={SelectionMode.Full}
              elementsSelectable={!pendingConnect}
              nodesDraggable={!busy && canvasTool === 'select' && !pendingConnect}
              nodesConnectable={!busy && !pendingConnect}
              nodeDragThreshold={0}
              noDragClassName="nodrag"
              deleteKeyCode={null}
              multiSelectionKeyCode="Shift"
              selectionKeyCode="Shift"
              minZoom={0.15}
              maxZoom={2}
              colorMode={theme}
              proOptions={{ hideAttribution: true }}
              ariaLabelConfig={{
                'node.a11yDescription.default': ui('按 Enter 选中节点；方向键移动，Shift 加速。使用顶部键盘连线建立依赖。'),
                'controls.fitView.ariaLabel': ui('适应全部'),
                'controls.zoomIn.ariaLabel': ui('放大'),
                'controls.zoomOut.ariaLabel': ui('缩小'),
                'controls.interactive.ariaLabel': ui('切换交互')
              }}
            >
              <Background
                color={theme === 'dark' ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.12)'}
                gap={22}
                size={1.2}
              />
              <Controls showInteractive={false} />
              <MiniMap
                pannable
                zoomable
                nodeColor={n =>
                  (n.data as Any).node.kind.startsWith('generate.')
                    ? theme === 'dark'
                      ? '#10B981'
                      : '#18181b'
                    : '#64748b'
                }
                maskColor={theme === 'dark' ? 'rgba(9,9,11,0.55)' : 'rgba(241,245,249,0.55)'}
              />
            </ReactFlow>

            {/* Empty Canvas Welcome */}
            {graph.nodes.length === 0 && (
              <div className="v2-empty-canvas">
                <div className="v2-empty-box">
                  <Sparkles size={26} style={{ color: 'var(--v2-accent)' }} />
                  <h2 style={{ fontSize: 16 }}>{ui('画布已就绪，开始创作吧')}</h2>
                  <p className="v2-muted" style={{ fontSize: 12.5 }}>
                    {ui('直接拖入本地图片/视频，新建视频分镜，或点击右上角让 AI 助手帮你自动搭好整套分镜。')}
                  </p>
                  <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                    <button type="button" className="v2-primary" disabled={busy} onClick={() => void create('generate.video')}>
                      <Film size={14} />
                      <span>{ui('新建视频分镜')}</span>
                    </button>
                    <button type="button" disabled={busy} onClick={() => void openImport()}>
                      <FolderOpen size={14} />
                      <span>{ui('导入本地素材')}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Context Menus */}
            {quickMenu && (
              <QuickMenu
                point={quickMenu.screen}
                title={quickMenu.title}
                actions={quickActions(graph, quickMenu.target)}
                onClose={() => setQuickMenu(null)}
                onAction={a => void performQuickAction(quickMenu.target, a)}
              />
            )}
            {canvasMenu && (
              <CanvasMenu
                shortcuts={shortcutPrefs.bindings}
                point={canvasMenu.screen}
                onClose={() => setCanvasMenu(null)}
                onAction={(action: CanvasAction) => {
                  const pos = canvasMenu.position;
                  setCanvasMenu(null);
                  if (action === 'import') void openImport(null, pos);
                  else void create(action === 'image' ? 'generate.image' : action === 'video' ? 'generate.video' : 'prompt', pos, true);
                }}
              />
            )}
          </div>

          {/* LibTV Compact Floating Bottom Composer Dock */}
          {selectedGenNode &&
            dockHiddenFor !== selectedGenNode.id &&
            !modal &&
            !setupOpen &&
            !agentHubOpen &&
            !legacyApiSettings && (
              <LibTvDock
                graph={graph}
                node={selectedGenNode}
                disabled={busy || Boolean(inline) || Boolean(state.strictMerge?.locked) || state.readOnly}
                onCommand={command}
                onDraft={(id, v) => handlers.current.markCardDraft('task-input:' + id, v)}
                onOpenSettings={openSetup}
                onClose={() => setDockHiddenFor(selectedGenNode.id)}
                onNotify={notify}
              />
            )}
        </main>

        {/* Composition Panel (for compose.video nodes) */}
        <CompositionPanel
          state={state}
          nodeId={sideDrawer && chosen?.kind === 'compose.video' ? chosen.id : null}
          command={command}
          onDraft={(v, id) => {
            c5Draft.current = v;
            setCompositionDraftNode(old => (old === id ? old : id));
            syncDraftFlag();
          }}
          onStart={startComposition}
          onClose={() => setSideDrawer(false)}
        />

        {/* Lightweight On-Demand Right Detail Drawer */}
        {sideDrawer && chosen && chosen.kind !== 'compose.video' && (
          <aside className="v2-side-drawer" aria-label={ui('卡片详情')}>
            <header className="v2-side-drawer-head">
              <div>
                <strong style={{ fontSize: 13.5 }}>{chosen.humanCode} · {chosen.label}</strong>
              </div>
              <button
                type="button"
                className="v2-ghost"
                style={{ padding: 4 }}
                onClick={() => {
                  draft.current = false;
                  syncDraftFlag();
                  setSideDrawer(false);
                }}
              >
                <X size={15} />
              </button>
            </header>
            <div className="v2-side-drawer-body">
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <span className="v2-muted">{ui('卡片名称')}</span>
                <input
                  disabled={busy}
                  key={chosen.id + chosen.label}
                  defaultValue={chosen.label}
                  maxLength={160}
                  onChange={e => {
                    draft.current = e.target.value !== chosen.label;
                    syncDraftFlag();
                  }}
                  onBlur={async e => {
                    const inputEl = e.currentTarget;
                    if (inputEl.value !== chosen.label) {
                      const r = await command({ type: 'node.label', nodeId: chosen.id, label: inputEl.value }, ui('已重命名'));
                      if (!r) inputEl.value = chosen.label;
                    }
                    draft.current = false;
                    syncDraftFlag();
                  }}
                />
              </label>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  style={{ flex: 1, fontSize: 12 }}
                  disabled={busy}
                  onClick={() => void performQuickAction(quickTarget(graph, 'node', chosen.id, []), 'clone', true)}
                >
                  <Copy size={13} />
                  <span>{ui('复制')}</span>
                </button>
                <button
                  type="button"
                  className="v2-danger"
                  style={{ flex: 1, fontSize: 12 }}
                  onClick={() => void performQuickAction(quickTarget(graph, 'node', chosen.id, []), 'remove', true)}
                >
                  <Trash2 size={13} />
                  <span>{ui('删除')}</span>
                </button>
              </div>

              {chosen.kind.startsWith('generate.') && (
                <GenerationInspector
                  n={chosen}
                  g={graph}
                  tab={inspectorTab}
                  setTab={setInspectorTab}
                  action={command}
                  queryRun={handlers.current.queryRun}
                  openPrompt={() => openPrompt(chosen.id)}
                  view={viewMedia}
                  hasDraft={inlineDirty}
                />
              )}

              {(chosen.kind.startsWith('asset.') || chosen.kind.startsWith('generate.')) && (
                <RelationEditor n={chosen} g={graph} action={command} disabled={busy || inlineDirty} />
              )}
            </div>
          </aside>
        )}

        {/* On-Demand Right Detail Drawer for Inspected Edge */}
        {sideDrawer && chosenEdge && (() => {
          const srcNode = graph.nodes.find((n: Any) => n.id === chosenEdge.source?.nodeId);
          const dstNode = graph.nodes.find((n: Any) => n.id === chosenEdge.target?.nodeId);
          const pinnedMid = chosenEdge.binding?.mediaRef?.mediaVersionId ?? null;
          const pinnedMeta = pinnedMid ? graph.mediaVersions?.[pinnedMid] : null;
          const pinnedTid = chosenEdge.binding?.textVersionId ?? null;
          const currentMid =
            srcNode?.kind?.startsWith('asset.')
              ? srcNode.payload?.mediaVersionId
              : srcNode?.kind?.startsWith('generate.') && srcNode.payload?.selectedResultId
                ? graph.results?.[srcNode.payload.selectedResultId]?.mediaVersionId
                : null;
          const currentTid = srcNode && ['text', 'prompt'].includes(srcNode.kind) ? srcNode.payload?.currentTextVersionId : null;
          const edgeStale =
            (pinnedMid && currentMid && pinnedMid !== currentMid) ||
            (pinnedTid && currentTid && pinnedTid !== currentTid) ||
            (chosenEdge.resolution === 'unresolved' && Boolean(currentMid));
          return (
            <aside className="v2-side-drawer" aria-label={ui('连线详情')}>
              <header className="v2-side-drawer-head">
                <div>
                  <strong style={{ fontSize: 13.5 }}>{ui('连线用途与固定版本')}</strong>
                </div>
                <button
                  type="button"
                  className="v2-ghost"
                  style={{ padding: 4 }}
                  onClick={() => {
                    setSideDrawer(false);
                    setInspectorTarget(null);
                  }}
                >
                  <X size={15} />
                </button>
              </header>
              <div className="v2-side-drawer-body">
                <div style={{ fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div>
                    <span className="v2-muted">{ui('来源卡片：')}</span>
                    <strong>{srcNode ? `${srcNode.humanCode} · ${srcNode.label}` : ui('已删来源')}</strong>
                  </div>
                  <div>
                    <span className="v2-muted">{ui('目标卡片：')}</span>
                    <strong>{dstNode ? `${dstNode.humanCode} · ${dstNode.label}` : ui('目标已删')}</strong>
                  </div>
                  <div>
                    <span className="v2-muted">{ui('连线用途：')}</span>
                    <span className="v2-badge">{ui(roles[chosenEdge.role] ?? chosenEdge.role)}</span>
                  </div>
                  <div>
                    <span className="v2-muted">{ui('绑定状态：')}</span>
                    <span className={'v2-badge ' + (edgeStale ? 'is-warn' : 'is-ok')}>
                      {chosenEdge.resolution === 'unresolved'
                        ? ui('等待来源出图')
                        : edgeStale
                          ? ui('来源已有新版本')
                          : ui('已绑定最新版本')}
                    </span>
                  </div>
                  {pinnedMeta && (
                    <div className="v2-muted" style={{ fontSize: 11.5 }}>
                      {`${pinnedMeta.width ?? ''}×${pinnedMeta.height ?? ''} · ${String(pinnedMeta.sha256 ?? '').slice(0, 10)}`}
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {edgeStale && (
                    <button
                      type="button"
                      className="v2-primary"
                      disabled={busy || inlineDirty}
                      onClick={() => void command({ type: 'edge.rebind', edgeId: chosenEdge.id }, ui('已将画布连线更新为最新版本'))}
                    >
                      {ui('更新连线至最新版')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="v2-danger"
                    disabled={busy || inlineDirty}
                    onClick={async () => {
                      const r = await command(
                        { type: 'relation.remove', edgeId: chosenEdge.id, targetNodeId: chosenEdge.target.nodeId },
                        ui('已断开连线')
                      );
                      if (r) {
                        setSideDrawer(false);
                        setInspectorTarget(null);
                      }
                    }}
                  >
                    <Trash2 size={13} />
                    <span>{ui('断开连线')}</span>
                  </button>
                </div>
              </div>
            </aside>
          );
        })()}
      </div>

      {/* Media Lightbox Preview */}
      {modal === 'media-view' && viewer && (() => {
        const viewerNode = graph.nodes.find((n: Any) => n.id === viewer.nodeId);
        const viewerMedia = graph.mediaVersions?.[viewer.mid];
        const viewerResult = viewer.resultId ? graph.results?.[viewer.resultId] : null;
        if (!viewerMedia) return null;
        const isVideoMedia = viewerMedia.type === 'video';
        const isAccepted = Boolean(viewerResult?.acceptance);
        const isSelectedOutput = Boolean(
          viewer.resultId && viewerNode?.payload?.selectedResultId === viewer.resultId
        );
        const extLabel = String(viewerMedia.ext ?? '').replace(/^\./, '').toUpperCase();
        const mediaMetaText = [
          viewerMedia.width && viewerMedia.height ? `${viewerMedia.width}×${viewerMedia.height}` : null,
          extLabel || null
        ]
          .filter(Boolean)
          .join(' · ');
        return (
          <div className="v2-overlay" onClick={() => { setModal(null); setViewer(null); }}>
            <div className="v2-modal is-media-viewer" onClick={e => e.stopPropagation()}>
              <header className="v2-modal-head">
                <div className="v2-media-viewer-head-title">
                  <h2>{viewerNode?.label ?? ui('媒体预览')}</h2>
                  {mediaMetaText && <span className="v2-badge">{mediaMetaText}</span>}
                </div>
                <button type="button" className="v2-ghost" aria-label={ui('关闭')} onClick={() => { setModal(null); setViewer(null); }}>
                  <X size={16} />
                </button>
              </header>
              <div className="v2-media-viewer-body">
                <div className="v2-media-viewer-stage">
                  <V2Media
                    type={viewerMedia.type}
                    url={'canvas://media/' + viewer.mid}
                    name={viewerNode?.label ?? ui('预览')}
                  />
                </div>
              </div>
              <footer className="v2-modal-foot v2-media-viewer-foot">
                <div className="v2-media-viewer-foot-group">
                  {viewer.resultId && (
                    <>
                      <ResultFileButton
                        g={graph}
                        nodeId={viewer.nodeId}
                        resultId={viewer.resultId}
                        mediaVersionId={viewer.mid}
                        action="save-as"
                        className="v2-primary"
                        icon={<Download size={14} />}
                        label={isVideoMedia ? ui('另存视频') : ui('另存图片')}
                        title={isVideoMedia ? ui('将此视频另存为可直接使用的高清文件') : ui('将此图片另存为可直接使用的高清文件')}
                        onSuccess={v => notify(ui('已保存：{name}', { name: v.fileName }))}
                        onError={msg => notify(msg, true)}
                      />
                      <ResultFileButton
                        g={graph}
                        nodeId={viewer.nodeId}
                        resultId={viewer.resultId}
                        mediaVersionId={viewer.mid}
                        action="reveal"
                        icon={<FolderOpen size={14} />}
                        label={ui('打开文件位置')}
                        title={ui('在文件夹中定位可直接使用的高清文件')}
                        onError={msg => notify(msg, true)}
                      />
                    </>
                  )}
                </div>
                <div className="v2-media-viewer-foot-group">
                  {viewer.resultId && (
                    isSelectedOutput ? (
                      <button
                        type="button"
                        disabled
                        className="v2-selected-output-btn"
                        title={ui('此版本已设为节点输出，供下游连线引用')}
                      >
                        <Check size={14} />
                        <span>{ui('已设为当前输出')}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy || inlineDirty}
                        title={ui('将此版本设为节点输出供下游连线使用（不会导出本地文件）')}
                        onClick={async () => {
                          await command(
                            {
                              type: isAccepted ? 'result.select' : 'result.accept',
                              nodeId: viewer.nodeId,
                              resultId: viewer.resultId
                            },
                            ui('已设为当前输出（供下游使用）')
                          );
                        }}
                      >
                        <Check size={14} />
                        <span>{ui('设为当前输出')}</span>
                      </button>
                    )
                  )}
                  <button type="button" onClick={() => { setModal(null); setViewer(null); }}>
                    {ui('关闭')}
                  </button>
                </div>
              </footer>
            </div>
          </div>
        );
      })()}

      {/* Text / Script Node Editor */}
      {modal === 'editor' && editor && (
        <div className="v2-overlay" onClick={() => { draft.current = false; syncDraftFlag(); setModal(null); setEditor(null); }}>
          <div className="v2-modal" onClick={e => e.stopPropagation()}>
            <header className="v2-modal-head">
              <h2>{ui('编辑文本内容')}</h2>
              <button type="button" className="v2-ghost" onClick={() => { draft.current = false; syncDraftFlag(); setModal(null); setEditor(null); }}>
                <X size={16} />
              </button>
            </header>
            <div className="v2-modal-body">
              <textarea
                autoFocus
                rows={10}
                maxLength={32000}
                value={editor.text}
                onChange={e => {
                  setEditor({ ...editor, text: e.target.value });
                  draft.current = e.target.value !== editor.original;
                  syncDraftFlag();
                }}
              />
              <span className="v2-muted" style={{ fontSize: 12 }}>
                {ui('{count} / 32000 字符', { count: editor.text.length })}
              </span>
            </div>
            <footer className="v2-modal-foot">
              <button type="button" onClick={() => { draft.current = false; syncDraftFlag(); setModal(null); setEditor(null); }}>
                {ui('取消')}
              </button>
              <button
                type="button"
                className="v2-primary"
                disabled={busy}
                onClick={async () => {
                  const r = await command({ type: 'node.text', nodeId: editor.id, text: editor.text }, ui('文本已更新'));
                  if (r) {
                    draft.current = false;
                    syncDraftFlag();
                    setEditor(null);
                    setModal(null);
                  }
                }}
              >
                <Check size={14} />
                <span>{ui('保存文本')}</span>
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* Batch Material Import */}
      {modal === 'material-batch' && materialBatchJob && (
        <div className="v2-overlay">
          <div className="v2-modal" onClick={e => e.stopPropagation()}>
            <header className="v2-modal-head">
              <h2>{ui('导入本地素材')}</h2>
            </header>
            <div className="v2-modal-body">
              <BatchMaterialImport
                job={materialBatchJob}
                g={graph}
                anchor={materialBatchAnchor.current}
                onChange={() => {
                  unwrap(api.read()).then(s => applyRef.current(s));
                }}
                onClose={() => {
                  setMaterialBatchJob(null);
                  setModal(null);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Single File Relocate Confirm */}
      {modal === 'import' && stage && (
        <div className="v2-overlay">
          <div className="v2-modal is-compact" onClick={e => e.stopPropagation()}>
            <header className="v2-modal-head">
              <h2>{relocate ? ui('确认重新定位原文件') : ui('确认导入素材')}</h2>
            </header>
            <div className="v2-modal-body">
              <strong>{stage.name}</strong>
              <p className="v2-muted" style={{ fontSize: 12.5 }}>
                {stage.metadata.mime} · {(stage.metadata.size / 1024 / 1024).toFixed(2)} MiB
              </p>
            </div>
            <footer className="v2-modal-foot">
              <button
                type="button"
                onClick={async () => {
                  await task(() => unwrap(api.cancelImport(stage.token)));
                  setStage(null);
                  setModal(null);
                  setRelocate(null);
                }}
              >
                {ui('取消')}
              </button>
              <button
                type="button"
                className="v2-primary"
                onClick={async () => {
                  const pos = chooseImportPosition(
                    { relocateId: relocate, explicitPosition: importPosition.current, nodes: current.current!.graph.nodes },
                    () => freePosition('asset.' + stage.metadata.type)
                  );
                  if (!pos) return;
                  const r = await task(
                    () =>
                      unwrap(
                        api.confirmImport({
                          token: stage.token,
                          expectedRevision: current.current!.graph.revision,
                          position: pos,
                          mode: relocate ? 'relocate' : 'import',
                          ...(relocate ? { mediaVersionId: relocate } : {})
                        })
                      ),
                    relocate ? ui('已重新定位原文件') : ui('素材已加入画布')
                  );
                  if (r) {
                    setStage(null);
                    setModal(null);
                    setRelocate(null);
                  }
                }}
              >
                {ui('确认')}
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      {modal === 'delete' && deletePreview && (
        <div className="v2-overlay" onClick={() => { setModal(null); setDeletePreview(null); }}>
          <div className="v2-modal is-compact" onClick={e => e.stopPropagation()}>
            <header className="v2-modal-head">
              <h2>{ui('确认删除')}</h2>
              <button type="button" className="v2-ghost" onClick={() => { setModal(null); setDeletePreview(null); }}>
                <X size={16} />
              </button>
            </header>
            <div className="v2-modal-body">
              <p style={{ fontSize: 13 }}>
                {ui('将删除 {nodes} 张卡片与 {edges} 条连线（随时可撤销，原生成记录保留）。', {
                  nodes: deletePreview.nodeIds.length,
                  edges: deletePreview.removedEdgeIds.length
                })}
              </p>
            </div>
            <footer className="v2-modal-foot">
              <button type="button" onClick={() => { setModal(null); setDeletePreview(null); }}>
                {ui('取消')}
              </button>
              <button
                type="button"
                className="v2-danger"
                disabled={busy}
                onClick={async () => {
                  try {
                    const op = confirmDeletion(current.current, deletePreview);
                    const r = await command(op, ui('已删除（可撤销）'));
                    if (r) {
                      setSelection(old => old.filter(id => r.state.graph.nodes.some((n: Any) => n.id === id)));
                      setEdgeIds(old => old.filter(id => r.state.graph.edges.some((e: Any) => e.id === id)));
                      setSideDrawer(false);
                    }
                  } catch (e: any) {
                    notify(ui(e.message), true);
                  } finally {
                    setModal(null);
                    setDeletePreview(null);
                  }
                }}
              >
                {ui('确认删除')}
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* 3D Studio Modal v2 (reuses StageEngine with clean dual-theme UI and instant close cleanup) */}
      {modal === 'studio' && studioOwner && (
        <StudioModalV2
          key={`${studioOwner.copyId}|${graph.projectId}|${studioRenderRequest?.studioId ?? 'studio-' + graph.projectId}`}
          owner={studioOwner}
          studioId={studioRenderRequest?.studioId ?? 'studio-' + graph.projectId}
          adapter={studioAdapter}
          renderRequest={studioRenderRequest}
          contentLocked={Boolean(state?.strictMerge?.locked)}
          onDraftChange={v => {
            studioDraft.current = v;
            setStudioHasDraft(v);
            syncDraftFlag();
          }}
          onClose={() => {
            studioDraft.current = false;
            setStudioHasDraft(false);
            syncDraftFlag();
            setStudioRenderRequest(null);
            setModal(null);
          }}
        />
      )}
    </div>
  );
}
