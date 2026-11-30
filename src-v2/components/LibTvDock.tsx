import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Plus,
  X,
  SlidersHorizontal,
  Check,
  AlertTriangle,
  Film,
  Image as ImageIcon,
  History,
  Settings,
  Loader2,
  Link2
} from 'lucide-react';
import { ui, uiFeedback, uiDetails, useUiLocale } from '../../shared/ui-locale.mjs';
import { effectiveInput, validateConnection } from '../../shared/core.mjs';
import {
  modelChoice,
  taskSettingsKey,
  validateProviderSelection,
  providerTaskValues,
  providerSelectionFromGraph
} from '../../shared/task-settings.mjs';
import { useTaskFields, discardTaskFields } from '../../src/task-drafts';
import { BytePlusVideoPanel } from '../../src/BytePlusVideoPanel';
import { BytePlusImagePanel } from '../../src/BytePlusImagePanel';
import { api, unwrap, MODE_LABELS, modeLabel, roleLabel, type Any } from '../api';

const FREE_RATIO_PRESETS = ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'];
const RATIO_FRIENDLY_LABELS: Record<string, string> = {
  adaptive: '自适应 (跟随素材)',
  auto: '自动',
  '1280:720': '1280:720 (16:9)',
  '720:1280': '720:1280 (9:16)',
  '1104:832': '1104:832 (4:3)',
  '832:1104': '832:1104 (3:4)',
  '960:960': '960:960 (1:1)',
  '1584:672': '1584:672 (21:9)',
  '672:1584': '672:1584 (9:21)'
};
const formatRatioLabel = (v: any) => {
  const s = String(v);
  return RATIO_FRIENDLY_LABELS[s] ? ui(RATIO_FRIENDLY_LABELS[s]) : s;
};

type LibTvDockProps = {
  graph: Any;
  node: Any;
  disabled: boolean;
  onCommand: (operation: Any, success?: string) => Promise<any>;
  onDraft: (nodeId: string, dirty: boolean) => void;
  onOpenSettings: (tab?: 'engines' | 'agent' | 'general') => void;
  onClose: () => void;
  onNotify: (text: string, error?: boolean) => void;
};

export function LibTvDock({
  graph,
  node,
  disabled,
  onCommand,
  onDraft,
  onOpenSettings,
  onClose,
  onNotify
}: LibTvDockProps) {
  useUiLocale(React);
  const nodeId = node.id;
  const isVideo = node.kind === 'generate.video';
  const kind = isVideo ? 'video' : 'image';
  const draftKey = `${kind}|${graph.projectId}|${graph.graphId}|${nodeId}`;

  const form = useTaskFields(draftKey, {
    route: '',
    inputDirty: false,
    providerModes: {} as Any,
    providerBank: {} as Record<string, Any[]>,
    providerParams: {} as Any,
    providerDimensions: {} as Any,
    baseSelectionKey: ''
  });

  const [snapshot, setSnapshot] = useState<Any | null>(null);
  const [context, setContext] = useState<Any | null>(null);
  const [promptText, setPromptText] = useState('');
  const [popover, setPopover] = useState<'none' | 'picker' | 'more' | 'byteplus'>('none');
  const [pickerRole, setPickerRole] = useState<string>('FIRST_FRAME');
  const [confirmPreview, setConfirmPreview] = useState<Any | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<Any | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadEpoch = useRef(0);
  const lastWiredSig = useRef<string | null>(null);
  const lastWiredAssetIds = useRef<string[]>([]);
  const lastRouteScope = useRef('');

  // Saved inline prompt from graph
  const savedInlinePrompt = graph.textVersions?.[node.payload.inlineTextVersionId]?.text ?? '';
  let effective: Any = { prompt: savedInlinePrompt };
  try {
    effective = effectiveInput(graph, node);
  } catch {}
  const promptDirty = promptText !== savedInlinePrompt;

  // Sync promptText when switching node or when graph inline prompt changes externally
  useEffect(() => {
    setPromptText(savedInlinePrompt);
  }, [nodeId, savedInlinePrompt]);

  // Load model config snapshot
  useEffect(() => {
    let live = true;
    const load = () => {
      unwrap(api.apiUiRead())
        .then(v => {
          if (live) setSnapshot(v);
        })
        .catch(e => {
          if (live) setError(e.code ?? 'UI_CONTEXT');
        });
    };
    load();
    window.addEventListener('api-ui-config-changed', load);
    return () => {
      live = false;
      window.removeEventListener('api-ui-config-changed', load);
    };
  }, [graph.projectId, graph.graphId, nodeId]);

  // Sync route from saved taskModel when clean
  useEffect(() => {
    if (!form.state.inputDirty) {
      form.patch({ route: node.payload.taskModel?.routingId ?? '' });
    }
  }, [node.payload.taskModel?.routingId, form.state.resetRevision]);

  const routes = (snapshot?.config?.routings ?? []).filter((r: Any) =>
    snapshot?.config?.models?.some(
      (m: Any) => m.modelId === r.modelId && m.mediaKind === kind.toUpperCase()
    )
  );
  const routeId = form.state.route || (routes.length === 1 && !node.payload.taskModel ? routes[0].routingId : '');
  const choice = snapshot && routeId ? modelChoice(snapshot.config, routeId) : null;
  const routeCaps = routeId ? snapshot?.routeCapabilities?.[routeId] : null;
  const isBytePlusTyped = isVideo
    ? Boolean(routeCaps?.VIDEO_REFERENCE)
    : Boolean(routeCaps?.IMAGE_REFERENCE?.imageOperations);

  const modes = Object.keys(routeCaps ?? {}).filter(m => Object.hasOwn(MODE_LABELS, m));
  const wired = providerSelectionFromGraph(graph, nodeId, routeCaps);
  const wiredIds = new Set(wired.wiredAssetIds);
  const mode = form.state.providerModes[routeId] ?? modes[0] ?? '';
  const cap = routeCaps?.[mode];
  const paramKey = `${routeId}|${mode}`;
  const selected = form.state.providerBank[paramKey] ?? [];
  const explicit = form.state.providerParams[paramKey] ?? {};
  const savedDefaults =
    node.payload.taskModel?.routingId === routeId &&
    node.payload.providerInputSelection?.defaults !== undefined
      ? node.payload.providerInputSelection.defaults
      : snapshot?.defaults?.[routeId] ?? {};
  const parts = providerTaskValues(
    cap,
    savedDefaults,
    explicit,
    form.state.providerDimensions[paramKey]
  );
  const parameters = parts.values;
  const key = taskSettingsKey(node);
  const locked = disabled || busy;

  // Report draft status to parent (only when form or prompt has unsaved local edits)
  const hasAnyLocalDraft = form.state.inputDirty || promptDirty;
  useEffect(() => {
    onDraft(nodeId, hasAnyLocalDraft);
  }, [nodeId, hasAnyLocalDraft]);

  // Load UI context and auto-sync wired canvas edges
  useEffect(() => {
    if (!routeId || isBytePlusTyped) return;
    const ticket = ++loadEpoch.current;
    let live = true;
    const scopeKey = `${graph.projectId}|${graph.graphId}|${nodeId}|${routeId}`;
    const scopeChanged = lastRouteScope.current !== scopeKey;
    const wiredChanged = !scopeChanged && lastWiredSig.current !== null && lastWiredSig.current !== wired.signature;
    const prevWiredIds = scopeChanged ? [] : lastWiredAssetIds.current;
    const removedWiredIds = new Set(prevWiredIds.filter(id => !wiredIds.has(id)));
    lastRouteScope.current = scopeKey;
    lastWiredSig.current = wired.signature;
    lastWiredAssetIds.current = wired.wiredAssetIds;

    const bankFromWired = (base: Record<string, Any[]>) => {
      const next = { ...base };
      if (removedWiredIds.size > 0) {
        for (const [k, list] of Object.entries(next)) {
          if (k.startsWith(`${routeId}|`) && Array.isArray(list)) {
            next[k] = list.filter((p: Any) => !removedWiredIds.has(p.assetNodeId));
          }
        }
      }
      for (const [m, list] of Object.entries(wired.selectionsByMode ?? {})) {
        if ((list as Any[]).length) next[`${routeId}|${m}`] = list as Any[];
      }
      return next;
    };

    unwrap(
      api.apiUiContext({
        projectId: graph.projectId,
        graphId: graph.graphId,
        nodeId,
        expectedRevision: graph.revision
      })
    )
      .then(c => {
        if (!live || ticket !== loadEpoch.current) return;
        setContext(c);
        const saved = node.payload.providerInputSelection;
        if (form.state.inputDirty) {
          if (!form.state.baseSelectionKey) form.patch({ baseSelectionKey: key });
          else if (wiredChanged && wired.recommendedMode && modes.includes(wired.recommendedMode)) {
            form.patch({
              providerModes: { ...form.state.providerModes, [routeId]: wired.recommendedMode },
              providerBank: bankFromWired(form.state.providerBank),
              baseSelectionKey: key
            });
          } else if (wiredChanged && removedWiredIds.size > 0) {
            form.patch({
              providerBank: bankFromWired(form.state.providerBank),
              baseSelectionKey: key
            });
          } else if (!form.state.providerModes[routeId] && wired.recommendedMode && modes.includes(wired.recommendedMode)) {
            form.patch({
              providerModes: { ...form.state.providerModes, [routeId]: wired.recommendedMode },
              providerBank: bankFromWired(form.state.providerBank),
              baseSelectionKey: key
            });
          }
        } else if (wiredChanged && wired.recommendedMode && modes.includes(wired.recommendedMode)) {
          form.patch({
            providerModes: { ...form.state.providerModes, [routeId]: wired.recommendedMode },
            providerBank: bankFromWired(form.state.providerBank),
            providerParams: {
              ...form.state.providerParams,
              [`${routeId}|${wired.recommendedMode}`]: saved?.parameters ?? {}
            },
            baseSelectionKey: key,
            inputDirty: true
          });
          onNotify(ui('已自动同步画布连线素材'));
        } else if (wiredChanged && removedWiredIds.size > 0) {
          form.patch({
            providerBank: bankFromWired(form.state.providerBank),
            baseSelectionKey: key
          });
        } else if (saved && node.payload.taskModel?.routingId === routeId) {
          form.patch({
            providerModes: { ...form.state.providerModes, [routeId]: saved.mode },
            providerBank: { ...bankFromWired(form.state.providerBank), [`${routeId}|${saved.mode}`]: saved.selections },
            providerParams: { ...form.state.providerParams, [`${routeId}|${saved.mode}`]: saved.parameters },
            baseSelectionKey: key
          });
        } else if (wired.recommendedMode && modes.includes(wired.recommendedMode)) {
          form.patch({
            providerModes: { ...form.state.providerModes, [routeId]: wired.recommendedMode },
            providerBank: bankFromWired(form.state.providerBank),
            baseSelectionKey: key
          });
        } else {
          form.patch({ baseSelectionKey: key });
        }
      })
      .catch(e => {
        if (live) setError(e.code ?? 'UI_CONTEXT');
      });

    return () => {
      live = false;
    };
  }, [graph.revision, graph.projectId, graph.graphId, nodeId, routeId, isBytePlusTyped, wired.signature, form.state.resetRevision]);

  const materials = (context?.byteplusMaterials ?? []).filter(
    (m: Any) => m.reference?.mediaKind === 'image'
  );
  const completedResults = [
    ...(context?.geminiTasks ?? []),
    ...(context?.openaiTasks ?? []),
    ...(context?.wanTasks ?? []),
    ...(context?.xaiTasks ?? []),
    ...(context?.klingTasks ?? []),
    ...(context?.minimaxTasks ?? []),
    ...(context?.bflTasks ?? []),
    ...(context?.runwayTasks ?? [])
  ].filter((t: Any) => t?.status === 'COMPLETED' && t?.result?.verified && t?.operationId);

  const onCanvasShas = new Set(
    Object.values(graph.mediaVersions ?? {})
      .map((m: any) => m?.sha256)
      .filter(Boolean)
  );

  const patchDirty = (patch: Any) => {
    setError('');
    form.patch({ ...patch, inputDirty: true });
  };

  const changeMode = (nextMode: string) => {
    const nextKey = `${routeId}|${nextMode}`;
    const existing = form.state.providerBank[nextKey] ?? [];
    const fromWired = (wired.selectionsByMode as Any)?.[nextMode] ?? [];
    patchDirty({
      providerModes: { ...form.state.providerModes, [routeId]: nextMode },
      ...(!nextMode.startsWith('TEXT_') && !existing.length && fromWired.length
        ? { providerBank: { ...form.state.providerBank, [nextKey]: fromWired } }
        : {})
    });
  };

  const syncFromWired = () => {
    const targetMode =
      wired.recommendedMode && modes.includes(wired.recommendedMode) ? wired.recommendedMode : mode;
    const nextBank = { ...form.state.providerBank };
    for (const [m, list] of Object.entries(wired.selectionsByMode ?? {})) {
      if ((list as Any[]).length) nextBank[`${routeId}|${m}`] = list as Any[];
    }
    patchDirty({
      providerModes: { ...form.state.providerModes, [routeId]: targetMode },
      providerBank: nextBank
    });
    onNotify(ui('已同步画布连线素材'));
  };

  const REF_EDGE_ROLES = new Set(['reference', 'product', 'character', 'scene', 'style', 'studio']);

  const findWiredEdgesForRef = (item: Any) => {
    const incoming = (graph.edges ?? []).filter(
      (e: Any) =>
        e.relation === 'input' &&
        e.target?.nodeId === nodeId &&
        e.source?.nodeId === item.assetNodeId
    );
    if (!incoming.length) return [];
    const exact = incoming.filter((e: Any) => {
      if (item.role === 'FIRST_FRAME') return e.role === 'firstFrame';
      if (item.role === 'LAST_FRAME') return e.role === 'lastFrame';
      return REF_EDGE_ROLES.has(e.role);
    });
    if (exact.length) return exact;
    return incoming.filter(
      (e: Any) => e.role === 'firstFrame' || e.role === 'lastFrame' || REF_EDGE_ROLES.has(e.role)
    );
  };

  const pickImage = async (assetNodeId: string, role: string) => {
    const ref = materials.find((m: Any) => m.reference.assetNodeId === assetNodeId)?.reference;
    if (!ref) return;
    const pick = {
      assetNodeId: ref.assetNodeId,
      mediaVersionId: ref.mediaVersionId,
      contentSha256: ref.contentSha256,
      role
    };
    const nextList = ['FIRST_FRAME', 'FIRST_LAST_FRAME'].includes(mode)
      ? [...selected.filter((p: Any) => p.role !== role), pick]
      : [...selected.filter((p: Any) => p.assetNodeId !== assetNodeId), pick];
    patchDirty({ providerBank: { ...form.state.providerBank, [paramKey]: nextList } });
    setPopover('none');

    // Sync canvas wire when picking an image in the composer dock
    const sourceNode = (graph.nodes ?? []).find((x: Any) => x.id === assetNodeId);
    const sourcePort = sourceNode?.ports?.find(
      (p: Any) => p.direction === 'out' && p.type === 'image' && p.key !== 'produces'
    );
    const preferredKey =
      role === 'FIRST_FRAME' ? 'firstFrame' : role === 'LAST_FRAME' ? 'lastFrame' : 'reference';
    const targetPort =
      node.ports?.find((p: Any) => p.direction === 'in' && p.key === preferredKey) ??
      node.ports?.find((p: Any) => p.direction === 'in' && p.key === 'reference');
    if (!sourcePort || !targetPort) return;
    const edgeRole =
      targetPort.key === 'firstFrame'
        ? 'firstFrame'
        : targetPort.key === 'lastFrame'
          ? 'lastFrame'
          : 'reference';
    const existingOnPort = (graph.edges ?? []).filter(
      (e: Any) => e.relation === 'input' && e.target?.nodeId === nodeId && e.target?.portId === targetPort.id
    );
    if (existingOnPort.some((e: Any) => e.source?.nodeId === assetNodeId && e.role === edgeRole)) {
      return;
    }
    const replaceEdge =
      (targetPort.key === 'firstFrame' || targetPort.key === 'lastFrame') && existingOnPort.length
        ? existingOnPort[0]
        : null;
    const conn = {
      sourceNodeId: assetNodeId,
      sourcePortId: sourcePort.id,
      targetNodeId: nodeId,
      targetPortId: targetPort.id,
      role: edgeRole,
      inputOrder: existingOnPort.reduce(
        (m: number, e: Any) => (e.id === replaceEdge?.id ? m : Math.max(m, (e.inputOrder ?? 0) + 1)),
        0
      )
    };
    try {
      validateConnection(graph, conn, { ignoreId: replaceEdge?.id ?? null });
    } catch {
      return;
    }
    const op = replaceEdge
      ? {
          type: 'transaction.batch',
          operations: [
            { type: 'relation.remove', edgeId: replaceEdge.id, targetNodeId: nodeId },
            { type: 'edge.connect', ...conn }
          ]
        }
      : { type: 'edge.connect', ...conn };
    await onCommand(op, ui('已连接画布参考图'));
  };

  const removeImage = async (index: number) => {
    const removed = selected[index];
    if (!removed) return;
    const nextList = selected.filter((_: Any, idx: number) => idx !== index);
    const edgesToRemove = findWiredEdgesForRef(removed);
    const nextBank: Record<string, Any[]> = { ...form.state.providerBank, [paramKey]: nextList };

    if (edgesToRemove.length > 0) {
      for (const m of modes) {
        const k = `${routeId}|${m}`;
        if (k !== paramKey && Array.isArray(nextBank[k])) {
          nextBank[k] = nextBank[k].filter((p: Any) => p.assetNodeId !== removed.assetNodeId);
        }
      }
      setError('');
      const hasOtherSavedSelection = Boolean(
        node.payload.providerInputSelection?.selections?.some(
          (p: Any) => p.assetNodeId !== removed.assetNodeId
        )
      );
      const keepDirty = form.state.inputDirty && (nextList.length > 0 || hasOtherSavedSelection);
      form.patch({ providerBank: nextBank, inputDirty: keepDirty });
      const op =
        edgesToRemove.length === 1
          ? { type: 'relation.remove', edgeId: edgesToRemove[0].id, targetNodeId: nodeId }
          : {
              type: 'transaction.batch',
              operations: edgesToRemove.map((e: Any) => ({
                type: 'relation.remove',
                edgeId: e.id,
                targetNodeId: nodeId
              }))
            };
      await onCommand(op, ui('已移除参考图并断开画布连线'));
      return;
    }

    patchDirty({ providerBank: nextBank });
  };

  const setParam = (name: string, val: any) => {
    const p = { ...(form.state.providerParams[paramKey] ?? {}) };
    if (val === undefined) delete p[name];
    else p[name] = val;
    patchDirty({ providerParams: { ...form.state.providerParams, [paramKey]: p } });
  };

  const buildSelection = () => ({
    version: 1,
    mode,
    selections: (mode.startsWith('TEXT_') ? [] : selected).map((r: Any, i: number) => ({
      assetNodeId: r.assetNodeId,
      mediaVersionId: r.mediaVersionId,
      contentSha256: r.contentSha256,
      role: r.role,
      sequenceIndex: i
    })),
    parameters: parts.overrides,
    defaults: parts.defaults
  });

  // Seamless commit helper (commits prompt + task settings if changed, returns latest graph)
  async function commitDraftsIfNeeded(): Promise<Any> {
    let latestGraph = graph;
    if (promptDirty) {
      const r = await onCommand(
        {
          type: 'generation.configure',
          nodeId,
          text: promptText,
          promptMode: node.payload.promptMode
        },
        ui('提示词已更新')
      );
      if (!r?.state?.graph) throw Object.assign(Error(ui('提示词未保存')), { code: 'PROMPT_SAVE_FAILED' });
      latestGraph = r.state.graph;
    }

    const v = buildSelection();
    validateProviderSelection(v);
    const binding = snapshot ? modelChoice(snapshot.config, routeId)?.binding : null;
    if (!binding) throw Object.assign(Error(ui('请先选择可用模型')), { code: 'CONFIG_REFERENCE_MISSING' });

    const currentNode = latestGraph.nodes.find((x: Any) => x.id === nodeId) ?? node;
    const desiredKey = taskSettingsKey({
      payload: { ...currentNode.payload, taskModel: binding, providerInputSelection: v }
    });
    const currentKey = taskSettingsKey(currentNode);

    if (form.state.inputDirty || desiredKey !== currentKey) {
      const r = await onCommand(
        {
          type: 'transaction.batch',
          operations: [
            { type: 'task.model.set', nodeId, model: binding },
            { type: 'provider.selection.set', nodeId, selection: v }
          ]
        },
        ui('任务设置已应用')
      );
      if (!r?.state?.graph) throw Object.assign(Error(ui('任务设置未保存')), { code: 'APPLY_FAILED' });
      latestGraph = r.state.graph;
      form.patch({ inputDirty: false, baseSelectionKey: desiredKey });
    }
    onDraft(nodeId, false);
    api.draft(false);
    return latestGraph;
  }

  async function handleSaveSettingsOnly() {
    setBusy(true);
    setError('');
    try {
      await commitDraftsIfNeeded();
      onNotify(ui('设置已应用到分镜卡片'));
    } catch (e: any) {
      setError(e.code ?? 'TASK_SETTINGS_INVALID');
    } finally {
      setBusy(false);
    }
  }

  // Smooth 1-Click Generate Flow: auto-apply -> fresh context -> preview -> show clean confirmation modal
  async function handleStartGenerate() {
    if (!routeId) {
      onOpenSettings('engines');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const latestGraph = await commitDraftsIfNeeded();
      const freshTarget = {
        projectId: latestGraph.projectId,
        graphId: latestGraph.graphId,
        nodeId,
        expectedRevision: latestGraph.revision
      };
      const freshCtx = await unwrap(api.apiUiContext(freshTarget));
      setContext(freshCtx);
      const freshMaterials = (freshCtx.byteplusMaterials ?? []).filter(
        (m: Any) => m.reference?.mediaKind === 'image'
      );
      const v = buildSelection();
      const picks = v.selections.map((p: Any) => {
        const cur = freshMaterials.find((m: Any) => m.reference.assetNodeId === p.assetNodeId)?.reference;
        if (!cur || cur.mediaVersionId !== p.mediaVersionId || cur.contentSha256 !== p.contentSha256) {
          throw { code: 'BP_MEDIA_VERSION_CHANGED' };
        }
        const a = freshCtx.assets.find(
          (a: Any) =>
            a.assetNodeId === p.assetNodeId &&
            a.version === p.mediaVersionId &&
            a.sha256 === p.contentSha256
        );
        if (!a) throw { code: 'BP_MEDIA_VERSION_CHANGED' };
        return { assetId: a.assetId, role: p.role };
      });
      const preview = await unwrap(
        api.apiUiPreview({
          target: freshTarget,
          routingId: routeId,
          configRevision: snapshot?.revision,
          mode,
          prompt: freshCtx.prompt,
          selectedImages: picks,
          overrides: parts.overrides
        })
      );
      if (!preview.ok) throw { code: preview.code };
      setConfirmTarget(freshTarget);
      setConfirmPreview(preview);
    } catch (e: any) {
      setError(e.code ?? 'TASK_SETTINGS_INVALID');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmSubmit() {
    if (!confirmPreview || !confirmTarget) return;
    setBusy(true);
    setError('');
    const p = confirmPreview;
    const t = confirmTarget;
    setConfirmPreview(null);
    setConfirmTarget(null);
    try {
      const res = await unwrap(api.apiUiSubmit({ target: t, previewId: p.previewId }));
      if (res?.canvasImported) window.dispatchEvent(new Event('c5-state-changed'));
      if (res?.status === 'COMPLETED') {
        onNotify(
          res.canvasImported
            ? ui('生成完成！结果已自动加入画布，记得点右上角「保存」')
            : res.canvasAlreadyImported
              ? ui('该生成结果已在画布中')
              : ui('生成已完成并保存，可在「更多 → 已完成结果」导入画布')
        );
      } else if (res?.diagnostic) {
        onNotify(ui(res.diagnostic));
      }
    } catch (e: any) {
      setError(e.code ?? 'TASK_SETTINGS_INVALID');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportResult(operationId: string) {
    setBusy(true);
    setError('');
    try {
      const res = await unwrap(
        api.apiUiImportResult({
          target: {
            projectId: graph.projectId,
            graphId: graph.graphId,
            nodeId,
            expectedRevision: graph.revision
          },
          operationId
        })
      );
      if (res?.imported) {
        window.dispatchEvent(new Event('c5-state-changed'));
        onNotify(ui('已导入到画布，请手动保存项目'));
      } else if (res?.alreadyOnCanvas) {
        onNotify(ui('该结果已在画布中'));
      }
    } catch (e: any) {
      setError(e.code ?? 'UI_ERROR');
    } finally {
      setBusy(false);
    }
  }

  const wiredMismatch = !isBytePlusTyped && wired.hasWiredImages && mode.startsWith('TEXT_');
  const ratioRule = cap?.parameters?.aspect_ratio ?? cap?.parameters?.ratio;
  const ratioKey = cap?.parameters?.aspect_ratio ? 'aspect_ratio' : cap?.parameters?.ratio ? 'ratio' : null;
  const durRule = cap?.parameters?.duration;
  const resKey = cap?.parameters?.resolution?.enum
    ? 'resolution'
    : cap?.parameters?.image_size?.enum
      ? 'image_size'
      : cap?.parameters?.area?.enum
        ? 'area'
        : cap?.parameters?.size?.enum
          ? 'size'
          : null;
  const resRule = resKey ? cap?.parameters?.[resKey] : null;
  const audioRule = cap?.parameters?.generate_audio ?? cap?.parameters?.audio;
  const audioKey = cap?.parameters?.generate_audio ? 'generate_audio' : cap?.parameters?.audio ? 'audio' : null;
  const audioLockedOnly = Boolean(audioRule?.enum && audioRule.enum.length <= 1);

  const extraParams = Object.entries(cap?.parameters ?? {}).filter(
    ([k]) =>
      ![
        'n',
        'outputCount',
        'output_count',
        'duration',
        'resolution',
        'image_size',
        'area',
        'ratio',
        'aspect_ratio',
        ...(resKey === 'size' ? ['size'] : []),
        'generate_audio',
        'audio'
      ].includes(k)
  );

  // Duration presets & bounds
  const durMin = durRule?.minimum ?? durRule?.min;
  const durMax = durRule?.maximum ?? durRule?.max;
  const durStep = durRule?.step ?? 1;
  const durPresets = durRule?.enum
    ? durRule.enum.filter((x: any) => typeof x === 'number')
    : durRule
      ? [...new Set([5, 8, 10, 12, 15].filter(v => (durMin === undefined || v >= durMin) && (durMax === undefined || v <= durMax)))]
      : [];

  return (
    <>
      <aside
        className={'v2-dock' + (hasAnyLocalDraft ? ' has-draft' : '')}
        aria-label={ui('底部创作台')}
        onMouseDown={e => e.stopPropagation()}
        onPointerDown={e => e.stopPropagation()}
        onWheel={e => e.stopPropagation()}
        onKeyDown={e => e.stopPropagation()}
      >
        {/* Anti-Mischarge Banner */}
        {wiredMismatch && (
          <div className="v2-dock-warning" role="alert">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <AlertTriangle size={14} style={{ color: 'var(--v2-warn)' }} />
              {ui('画布已连接参考图，但当前是「纯文字生成」模式，提交时不会发送图片。')}
            </span>
            {wired.recommendedMode && modes.includes(wired.recommendedMode) && (
              <button type="button" style={{ minHeight: 26, fontSize: 12 }} onClick={syncFromWired}>
                {ui('切换为「{mode}」', { mode: modeLabel(wired.recommendedMode) })}
              </button>
            )}
          </div>
        )}

        {/* Row 1: Visual Thumbnail Reference Slots + Direct Editable Prompt */}
        <div className="v2-dock-top">
          {!isBytePlusTyped && !mode.startsWith('TEXT_') && (
            <div className="v2-ref-slots">
              {selected.map((r: Any, i: number) => (
                <div
                  key={`${r.assetNodeId}:${r.role}:${i}`}
                  className="v2-ref-thumb"
                  title={
                    wiredIds.has(r.assetNodeId)
                      ? ui('{role} · 来自画布连线', { role: roleLabel(r.role) })
                      : roleLabel(r.role)
                  }
                >
                  <img src={`canvas://media/${r.mediaVersionId}`} alt={roleLabel(r.role || 'REFERENCE')} />
                  <span>{roleLabel(r.role || 'REFERENCE')}</span>
                  <button
                    type="button"
                    className="v2-ref-del"
                    aria-label={ui('移除参考图')}
                    disabled={locked}
                    onClick={() => void removeImage(i)}
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="v2-ref-add"
                disabled={locked}
                onClick={() => {
                  const defaultRole =
                    mode === 'FIRST_FRAME'
                      ? 'FIRST_FRAME'
                      : mode === 'FIRST_LAST_FRAME'
                        ? selected.some((x: Any) => x.role === 'FIRST_FRAME')
                          ? 'LAST_FRAME'
                          : 'FIRST_FRAME'
                        : 'REFERENCE';
                  setPickerRole(defaultRole);
                  setPopover(p => (p === 'picker' ? 'none' : 'picker'));
                }}
                title={ui('选择或更换首帧 / 尾帧 / 参考图')}
              >
                <Plus size={15} />
                <span>{selected.length ? ui('添加') : mode === 'FIRST_FRAME' ? ui('首帧') : ui('选图')}</span>
              </button>
            </div>
          )}

          <div className="v2-dock-prompt">
            <div className="v2-dock-prompt-meta">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="v2-dock-node-tag">
                  {isVideo ? <Film size={12} /> : <ImageIcon size={12} />}
                  {node.humanCode}
                </span>
                <strong style={{ fontSize: 12.5 }}>{node.label}</strong>
                {wired.wiredAssetIds.length > 0 && (
                  <span className="v2-badge is-ok" style={{ fontSize: 10.5 }}>
                    <Link2 size={10} />
                    {ui('已连 {count} 图', { count: wired.wiredAssetIds.length })}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="v2-ghost"
                style={{ minHeight: 22, padding: '0 4px' }}
                aria-label={ui('收起底部创作栏')}
                onClick={onClose}
              >
                <X size={14} />
              </button>
            </div>

            <textarea
              className="v2-dock-textarea"
              rows={2}
              maxLength={32000}
              disabled={locked}
              placeholder={isVideo ? ui('描述你想生成的画面、动作与镜头语言…') : ui('描述你想创作的画面内容与风格…')}
              value={promptText}
              onChange={e => setPromptText(e.target.value)}
            />
          </div>
        </div>

        {/* Visual Image Picker Popover */}
        {popover === 'picker' && (
          <div className="v2-dock-popover">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <strong>{ui('选择项目中的图片')}</strong>
                {mode === 'FIRST_LAST_FRAME' && (
                  <div className="v2-dur-group">
                    {(['FIRST_FRAME', 'LAST_FRAME'] as const).map(r => (
                      <button
                        type="button"
                        key={r}
                        className={'v2-dur-btn' + (pickerRole === r ? ' is-active' : '')}
                        onClick={() => setPickerRole(r)}
                      >
                        {ui('设为{role}', { role: roleLabel(r) })}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {wired.hasWiredImages && (
                  <button type="button" style={{ minHeight: 26, fontSize: 11.5 }} onClick={syncFromWired}>
                    {ui('同步画布连线')}
                  </button>
                )}
                <button type="button" className="v2-ghost" style={{ minHeight: 26, padding: 2 }} onClick={() => setPopover('none')}>
                  <X size={14} />
                </button>
              </div>
            </div>
            {materials.length > 0 ? (
              <div className="v2-picker-grid">
                {materials.map((m: Any) => (
                  <button
                    type="button"
                    key={m.reference.assetNodeId}
                    className="v2-picker-item"
                    onClick={() => pickImage(m.reference.assetNodeId, pickerRole)}
                  >
                    <img src={`canvas://media/${m.reference.mediaVersionId}`} alt={m.label} />
                    <span>
                      {m.label}
                      {wiredIds.has(m.reference.assetNodeId) ? ui(' · 已连') : ''}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="v2-muted" style={{ fontSize: 12 }}>
                {ui('当前画布还没有图片素材，可直接把本地图片拖入画布。')}
              </p>
            )}
          </div>
        )}

        {/* Advanced Params & Completed Results Popover */}
        {popover === 'more' && (
          <div className="v2-dock-popover">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 12 }}>{ui('更多参数与已完成结果')}</strong>
              <button type="button" className="v2-ghost" style={{ minHeight: 24, padding: 2 }} onClick={() => setPopover('none')}>
                <X size={14} />
              </button>
            </div>
            {extraParams.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
                {extraParams.map(([k, rule]: [string, any]) => {
                  const val = parameters[k];
                  const labelKey =
                    ({
                      steps: '步数',
                      cfg_scale: '引导强度',
                      guidance: '引导强度',
                      seed: '随机种子',
                      width: '宽度',
                      height: '高度',
                      size: '自定义尺寸',
                      quality: '画质',
                      output_format: '输出格式',
                      mime_type: '输出格式',
                      background: '背景',
                      watermark: '水印',
                      prompt_extend: '提示词扩展',
                      grounding: '联网参考',
                      moderation: '安全等级'
                    } as Any)[k];
                  const label = labelKey ? ui(labelKey) : k;
                  if (rule?.enum) {
                    return (
                      <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11.5 }}>
                        <span className="v2-muted">{label}</span>
                        <select
                          style={{ minWidth: 96, padding: '4px 8px', fontSize: 12 }}
                          disabled={locked}
                          value={String(val ?? '')}
                          onChange={e =>
                            setParam(
                              k,
                              rule.enum.find((x: any) => String(x) === e.target.value)
                            )
                          }
                        >
                          {rule.enum.map((opt: any) => (
                            <option key={String(opt)} value={String(opt)}>
                              {String(opt)}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  }
                  if (rule?.type === 'boolean') {
                    return (
                      <label
                        key={k}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 12,
                          padding: '5px 8px',
                          borderRadius: 8,
                          background: 'var(--v2-surface-solid)',
                          border: '1px solid var(--v2-border)',
                          cursor: 'pointer'
                        }}
                      >
                        <input
                          type="checkbox"
                          disabled={locked}
                          checked={Boolean(val)}
                          onChange={e => setParam(k, e.target.checked)}
                        />
                        <span>{label}</span>
                      </label>
                    );
                  }
                  return (
                    <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11.5 }}>
                      <span className="v2-muted">{label}</span>
                      <input
                        style={{ width: 110, padding: '4px 8px', fontSize: 12 }}
                        disabled={locked}
                        type={rule.type === 'number' || typeof val === 'number' ? 'number' : 'text'}
                        value={val ?? ''}
                        onChange={e =>
                          setParam(
                            k,
                            e.target.value === ''
                              ? undefined
                              : rule.type === 'number'
                                ? Number(e.target.value)
                                : e.target.value
                          )
                        }
                      />
                    </label>
                  );
                })}
              </div>
            )}
            {completedResults.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span className="v2-muted" style={{ fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <History size={12} /> {ui('已完成的历史生成（{count}）', { count: completedResults.length })}
                </span>
                {completedResults.map((t: Any) => {
                  const onCanvas = onCanvasShas.has(t.result.sha256);
                  return (
                    <div
                      key={t.operationId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: 12,
                        padding: '4px 8px',
                        borderRadius: 8,
                        background: 'var(--v2-surface-solid)'
                      }}
                    >
                      <span>
                        {t.snapshot?.modelName ?? t.snapshot?.protocol} ·{' '}
                        {t.result.mime.startsWith('video/') ? ui('视频') : ui('图片')}
                      </span>
                      {onCanvas ? (
                        <span className="v2-badge is-ok">{ui('已在画布')}</span>
                      ) : (
                        <button
                          type="button"
                          style={{ minHeight: 24, fontSize: 11.5 }}
                          disabled={locked}
                          onClick={() => void handleImportResult(t.operationId)}
                        >
                          {ui('导入画布')}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* BytePlus Full-Feature Slide-Up Panel (preserves 100% Seedance / Seedream 5-mode fidelity) */}
        {popover === 'byteplus' && isBytePlusTyped && (
          <div className="v2-dock-popover" style={{ maxHeight: 340 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 12.5 }}>{ui('即梦 / BytePlus 高级创作设置')}</strong>
              <button type="button" className="v2-ghost" style={{ minHeight: 24, padding: 2 }} onClick={() => setPopover('none')}>
                <X size={14} />
              </button>
            </div>
            {isVideo ? (
              <BytePlusVideoPanel
                g={graph}
                nodeId={nodeId}
                routeId={routeId}
                taskUI
                disabled={locked}
                onApply={onCommand}
                onDraft={onDraft}
              />
            ) : (
              <BytePlusImagePanel
                g={graph}
                nodeId={nodeId}
                routeId={routeId}
                taskUI
                disabled={locked}
                onApply={onCommand}
                onDraft={onDraft}
              />
            )}
          </div>
        )}

        {error && (
          <div role="alert" style={{ fontSize: 12, color: 'var(--v2-danger)' }}>
            {uiFeedback(React, error, true)}
          </div>
        )}

        {/* Row 2: Single Horizontal Pill Toolbar + Smooth Generate CTA */}
        <div className="v2-dock-bottom">
          <div className="v2-dock-controls">
            {/* Model Select */}
            <select
              data-v2-control="model-select"
              aria-label={ui('选择模型')}
              value={routeId}
              disabled={locked || !snapshot}
              onChange={e => {
                if (e.target.value === '__ADD__') {
                  onOpenSettings('engines');
                  return;
                }
                form.patch({ route: e.target.value, inputDirty: true });
                setPopover('none');
              }}
            >
              <option value="">{routes.length ? ui('选择创作模型…') : ui('先添加模型…')}</option>
              {routes.map((r: Any) => (
                <option key={r.routingId} value={r.routingId}>
                  {modelChoice(snapshot!.config, r.routingId)?.label}
                </option>
              ))}
              <option value="__ADD__">{ui('+ 添加或管理模型…')}</option>
            </select>

            {/* Standard Provider Controls */}
            {!isBytePlusTyped && choice && modes.length > 0 && (
              <>
                <select
                  aria-label={ui('生成模式')}
                  value={mode}
                  disabled={locked}
                  onChange={e => changeMode(e.target.value)}
                >
                  {modes.map(m => (
                    <option key={m} value={m}>
                      {modeLabel(m)}
                    </option>
                  ))}
                </select>

                {ratioKey && ratioRule?.enum && (
                  <select
                    aria-label={ui('画面比例')}
                    value={String(parameters[ratioKey] ?? '')}
                    disabled={locked}
                    onChange={e =>
                      setParam(
                        ratioKey,
                        ratioRule.enum.find((x: any) => String(x) === e.target.value)
                      )
                    }
                  >
                    {ratioRule.enum.map((v: any) => (
                      <option key={String(v)} value={String(v)}>
                        {formatRatioLabel(v)}
                      </option>
                    ))}
                  </select>
                )}

                {ratioKey && !ratioRule?.enum && ratioRule?.type === 'string' && (() => {
                  const cur = String(parameters[ratioKey] ?? '1:1');
                  const isPreset = FREE_RATIO_PRESETS.includes(cur);
                  return (
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <select
                        aria-label={ui('画面比例')}
                        value={isPreset ? cur : '__CUSTOM__'}
                        disabled={locked}
                        onChange={e => {
                          if (e.target.value !== '__CUSTOM__') setParam(ratioKey, e.target.value);
                          else if (isPreset) setParam(ratioKey, '5:4');
                        }}
                      >
                        {FREE_RATIO_PRESETS.map(r => (
                          <option key={r} value={r}>
                            {formatRatioLabel(r)}
                          </option>
                        ))}
                        <option value="__CUSTOM__">{ui('自定义比例…')}</option>
                      </select>
                      {!isPreset && (
                        <input
                          aria-label={ui('自定义比例')}
                          style={{ width: 68, minHeight: 32, padding: '4px 7px', fontSize: 12, textAlign: 'center' }}
                          disabled={locked}
                          placeholder={ui('如 5:4')}
                          value={cur}
                          onChange={e => setParam(ratioKey, e.target.value.trim())}
                        />
                      )}
                    </div>
                  );
                })()}

                {durRule && (
                  <div className="v2-dur-group" aria-label={ui('视频时长')}>
                    {!durRule.enum && (
                      <button
                        type="button"
                        className="v2-dur-step"
                        disabled={locked || (durMin !== undefined && Number(parameters.duration ?? durMin) <= durMin)}
                        onClick={() => {
                          const cur = Number(parameters.duration ?? durMin ?? 5);
                          setParam('duration', Math.max(durMin ?? 1, cur - durStep));
                        }}
                      >
                        −
                      </button>
                    )}
                    {durPresets.map((d: number) => (
                      <button
                        type="button"
                        key={d}
                        className={'v2-dur-btn' + (Number(parameters.duration) === d ? ' is-active' : '')}
                        disabled={locked}
                        onClick={() => setParam('duration', d)}
                      >
                        {d}s
                      </button>
                    ))}
                    {!durPresets.includes(Number(parameters.duration)) &&
                      Number.isFinite(Number(parameters.duration)) && (
                        <span className="v2-dur-btn is-active">{parameters.duration}s</span>
                      )}
                    {!durRule.enum && (
                      <button
                        type="button"
                        className="v2-dur-step"
                        disabled={locked || (durMax !== undefined && Number(parameters.duration ?? durMin) >= durMax)}
                        onClick={() => {
                          const cur = Number(parameters.duration ?? durMin ?? 5);
                          setParam('duration', Math.min(durMax ?? 60, cur + durStep));
                        }}
                      >
                        +
                      </button>
                    )}
                  </div>
                )}

                {resKey && resRule?.enum && (
                  <select
                    aria-label={ui('解析度')}
                    value={String(parameters[resKey] ?? '')}
                    disabled={locked}
                    onChange={e =>
                      setParam(
                        resKey,
                        resRule.enum.find((x: any) => String(x) === e.target.value)
                      )
                    }
                  >
                    {resRule.enum.map((v: any) => (
                      <option key={String(v)} value={String(v)}>
                        {String(v)}
                      </option>
                    ))}
                  </select>
                )}

                {audioKey &&
                  (audioLockedOnly ? (
                    <span className="v2-badge" title={ui('该模型默认附带原生音频')}>
                      {ui('原生音频')}
                    </span>
                  ) : (
                    <button
                      type="button"
                      style={{ minHeight: 32, fontSize: 12, padding: '0 10px' }}
                      disabled={locked}
                      onClick={() => setParam(audioKey, !parameters[audioKey])}
                    >
                      {parameters[audioKey] ? ui('声音：开') : ui('声音：关')}
                    </button>
                  ))}

                {(extraParams.length > 0 || completedResults.length > 0) && (
                  <button
                    type="button"
                    style={{ minHeight: 32, fontSize: 12, padding: '0 10px' }}
                    onClick={() => setPopover(p => (p === 'more' ? 'none' : 'more'))}
                  >
                    <SlidersHorizontal size={13} />
                    <span>
                      {completedResults.length
                        ? ui('更多 ({count})', { count: completedResults.length })
                        : ui('更多')}
                    </span>
                  </button>
                )}
              </>
            )}

            {!routeId && (
              <button
                type="button"
                style={{ minHeight: 32, fontSize: 12 }}
                onClick={() => onOpenSettings('engines')}
              >
                <Settings size={13} />
                <span>{ui('30 秒配置模型')}</span>
              </button>
            )}
          </div>

          {/* Right Primary CTA */}
          <div className="v2-dock-cta">
            {hasAnyLocalDraft && !isBytePlusTyped && (
              <>
                <button
                  type="button"
                  className="v2-ghost"
                  data-v2-action="reset-draft"
                  style={{ fontSize: 12 }}
                  disabled={locked}
                  onClick={() => {
                    setPromptText(savedInlinePrompt);
                    discardTaskFields([draftKey]);
                    onDraft(nodeId, false);
                  }}
                >
                  {ui('重置')}
                </button>
                <button
                  type="button"
                  data-v2-action="save-draft"
                  style={{ fontSize: 12 }}
                  disabled={locked}
                  onClick={() => void handleSaveSettingsOnly()}
                >
                  <Check size={13} />
                  <span>{ui('仅保存')}</span>
                </button>
              </>
            )}

            {isBytePlusTyped ? (
              <button
                type="button"
                className="v2-primary"
                onClick={() => setPopover(p => (p === 'byteplus' ? 'none' : 'byteplus'))}
              >
                <SlidersHorizontal size={14} />
                <span>{popover === 'byteplus' ? ui('收起即梦面板') : ui('配置并生成')}</span>
              </button>
            ) : (
              <button
                type="button"
                className="v2-primary"
                disabled={locked || !routeId || !modes.length}
                onClick={() => void handleStartGenerate()}
              >
                {busy ? <Loader2 size={14} className="v2-spin" /> : <Play size={14} />}
                <span>{isVideo ? ui('生成视频') : ui('生成图片')}</span>
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Clean 1-Click Confirmation Modal (Preserves 100% Backend Preview + Native Safety) */}
      {confirmPreview && (
        <div className="v2-overlay" onClick={() => setConfirmPreview(null)}>
          <div className="v2-modal is-compact" onClick={e => e.stopPropagation()}>
            <header className="v2-modal-head">
              <h2>{isVideo ? ui('确认本次视频生成') : ui('确认本次图片生成')}</h2>
              <button type="button" className="v2-ghost" onClick={() => setConfirmPreview(null)}>
                <X size={16} />
              </button>
            </header>
            <div className="v2-modal-body">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: 12,
                  borderRadius: 12,
                  background: 'var(--v2-raised)',
                  border: '1px solid var(--v2-border)'
                }}
              >
                {selected[0] && (
                  <img
                    src={`canvas://media/${selected[0].mediaVersionId}`}
                    alt={ui('参考图')}
                    style={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 8 }}
                  />
                )}
                <div style={{ minWidth: 0, fontSize: 12.5 }}>
                  <div style={{ fontWeight: 650 }}>
                    {confirmPreview.summary?.modelName ?? choice?.model?.displayName}
                  </div>
                  <div className="v2-muted" style={{ fontSize: 12, marginTop: 2 }}>
                    {modeLabel(confirmPreview.summary?.mode ?? '')}
                    {confirmPreview.summary?.parameters?.aspect_ratio
                      ? ` · ${confirmPreview.summary.parameters.aspect_ratio}`
                      : ''}
                    {confirmPreview.summary?.parameters?.duration
                      ? ui(' · {seconds} 秒', { seconds: confirmPreview.summary.parameters.duration })
                      : ''}
                    {confirmPreview.summary?.parameters?.resolution
                      ? ` · ${confirmPreview.summary.parameters.resolution}`
                      : ''}
                  </div>
                </div>
              </div>

              <p style={{ fontSize: 12.5, lineHeight: 1.6 }} className="v2-muted">
                {confirmPreview.summary?.protocol === 'OLLAMA_IMAGE_0150'
                  ? ui('本次将向本机 Ollama 发送单次生图请求，不产生云端费用。')
                  : confirmPreview.summary?.protocol === 'SD_WEBUI_LOCAL'
                    ? ui('本次将向本机 Stable Diffusion 发送单次生图请求，不产生云端费用。')
                    : ui('本次将向所选模型厂商发送 1 次真实生成请求（可能产生费用，以账户实际计费为准）。生成完成后结果会自动加入画布，超时绝不自动重发。')}
              </p>

              {uiDetails(React, confirmPreview.summary, '技术详情')}
            </div>
            <footer className="v2-modal-foot">
              <button
                type="button"
                data-v2-action="cancel-confirm"
                onClick={() => setConfirmPreview(null)}
              >
                {ui('取消')}
              </button>
              <button
                type="button"
                className="v2-primary"
                disabled={busy}
                onClick={() => void handleConfirmSubmit()}
              >
                <Check size={14} />
                <span>{ui('确认并生成')}</span>
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
