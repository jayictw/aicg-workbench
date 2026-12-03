import type { Any } from '../api';

export type RecommendedModelPreset = {
  wireId: string;
  label: string;
  displayName?: string;
  canonicalModel?: string;
  requiresEndpointId?: boolean;
  aliases?: string[];
  mediaKind: 'VIDEO' | 'IMAGE';
  platformId: string;
};

export const BYTEPLUS_CANONICAL_BY_PLATFORM: Record<string, { canonicalModel: string; displayName: string }> = {
  'BP.V': { canonicalModel: 'dreamina-seedance-2-5-260628', displayName: 'Dreamina Seedance 2.5' },
  'BP.I': { canonicalModel: 'dola-seedream-5-0-pro-260628', displayName: 'Dola Seedream 5.0 Pro' }
};

export const BYTEPLUS_ENDPOINT_RE = /^ep-[A-Za-z0-9][A-Za-z0-9-]{0,124}$/;

export type EnginePreset = {
  id: string;
  name: string;
  desc: string;
  platformIds: string[];
  recommendedModels: RecommendedModelPreset[];
  isLocal?: boolean;
};

export const ENGINE_CARDS: EnginePreset[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    desc: '支持文生图、首帧/首尾帧/多参考图生视频，速度快、理解准确。',
    platformIds: ['G.O', 'G.I'],
    recommendedModels: [
      {
        wireId: 'gemini-omni-1.2-flash',
        label: 'Gemini 1.2 视频（首帧/多图/15s）',
        mediaKind: 'VIDEO',
        platformId: 'G.O',
        aliases: ['Gemini 1.2', 'Gemini 1.2 Video']
      },
      {
        wireId: 'gemini-3.1-flash-image',
        label: 'Gemini 3.1 生图',
        mediaKind: 'IMAGE',
        platformId: 'G.I',
        aliases: ['Gemini 3.1', 'Gemini 3.1 Image']
      },
      {
        wireId: 'gemini-nano-banana-2.1',
        label: 'Nano Banana 2.1 生图',
        displayName: 'Nano Banana 2.1',
        mediaKind: 'IMAGE',
        platformId: 'G.I',
        aliases: ['Nano Banana 2.1', 'Nano Banana 2.1 Image', 'nano-banana-2.1']
      }
    ]
  },
  {
    id: 'byteplus',
    name: '即梦 / BytePlus',
    desc: 'Seedance 2.5 视频与 Seedream 5.0 Pro 高清生图，需填入 BytePlus ModelArk Endpoint ID（ep-...）。',
    platformIds: ['BP.V', 'BP.I'],
    recommendedModels: [
      {
        wireId: '',
        canonicalModel: 'dreamina-seedance-2-5-260628',
        displayName: 'Dreamina Seedance 2.5',
        label: 'Seedance 2.5 视频（填入 ep-... 接入点 ID）',
        mediaKind: 'VIDEO',
        platformId: 'BP.V',
        requiresEndpointId: true
      },
      {
        wireId: '',
        canonicalModel: 'dola-seedream-5-0-pro-260628',
        displayName: 'Dola Seedream 5.0 Pro',
        label: 'Seedream 5.0 Pro 生图（填入 ep-... 接入点 ID）',
        mediaKind: 'IMAGE',
        platformId: 'BP.I',
        requiresEndpointId: true
      }
    ]
  },
  {
    id: 'minimax',
    name: 'MiniMax 海螺',
    desc: '海螺 H3 / 2.3 视频与 H3 / image-01 生图，支持国际版与中国区。',
    platformIds: ['M.V2', 'M.I.H3', 'M.V1', 'M.I', 'M.V2.CN', 'M.I.H3.CN', 'M.V1.CN', 'M.I.CN'],
    recommendedModels: [
      { wireId: 'MiniMax-H3', label: 'MiniMax H3 视频', mediaKind: 'VIDEO', platformId: 'M.V2' },
      { wireId: 'MiniMax-H3-Image', label: 'MiniMax H3 生图', mediaKind: 'IMAGE', platformId: 'M.I.H3' },
      { wireId: 'MiniMax-Hailuo-2.3', label: 'Hailuo 2.3 视频', mediaKind: 'VIDEO', platformId: 'M.V1' },
      { wireId: 'image-01', label: 'image-01 生图', mediaKind: 'IMAGE', platformId: 'M.I' }
    ]
  },
  {
    id: 'xai',
    name: 'xAI Grok',
    desc: 'Grok Imagine 视频与文生图，响应快、风格表现强。',
    platformIds: ['X.V', 'X.I'],
    recommendedModels: [
      { wireId: 'grok-imagine-video-1.5', label: 'Grok Imagine 1.5 视频', mediaKind: 'VIDEO', platformId: 'X.V' },
      { wireId: 'grok-imagine-image-2.0', label: 'Grok Imagine 2.0 生图', mediaKind: 'IMAGE', platformId: 'X.I' }
    ]
  },
  {
    id: 'kling',
    name: '可灵 Kling',
    desc: '人物动作自然连贯，电影运镜表现稳定。',
    platformIds: ['K'],
    recommendedModels: [
      { wireId: 'kling-3.0', label: 'Kling 3.0 视频', mediaKind: 'VIDEO', platformId: 'K' },
      { wireId: 'kling-v3', label: 'Kling V3 生图', mediaKind: 'IMAGE', platformId: 'K' }
    ]
  },
  {
    id: 'runway',
    name: 'Runway',
    desc: '广告级光影质感与首帧运镜控制。',
    platformIds: ['R'],
    recommendedModels: [
      { wireId: 'gen4.5', label: 'Gen-4.5 视频', mediaKind: 'VIDEO', platformId: 'R' },
      { wireId: 'gen4_image', label: 'Gen-4 生图', mediaKind: 'IMAGE', platformId: 'R' }
    ]
  },
  {
    id: 'openai',
    name: 'OpenAI',
    desc: '高质量文字生图与图文参考编辑。',
    platformIds: ['O.I'],
    recommendedModels: [
      { wireId: 'gpt-image-2.6-flare', label: 'GPT Image 生图', mediaKind: 'IMAGE', platformId: 'O.I' }
    ]
  },
  {
    id: 'wan',
    name: '阿里云百炼 Wan',
    desc: '通义万相 3.0 视频生成，支持首帧与多参考图。',
    platformIds: ['A.V'],
    recommendedModels: [
      { wireId: 'wan3.0-video', label: 'Wan 3.0 视频', mediaKind: 'VIDEO', platformId: 'A.V' }
    ]
  },
  {
    id: 'sd_local',
    name: '本地 Stable Diffusion',
    desc: '直连本机 WebUI（127.0.0.1:7860），无需密钥、免费本地出图。',
    platformIds: ['SD_LOCAL'],
    isLocal: true,
    recommendedModels: []
  }
];

export type EngineStatusKind = 'unconfigured' | 'ready' | 'partial' | 'missing';

export type EngineConnectionStatusItem = {
  connection: Any;
  connectionId: string;
  displayName: string;
  label: string;
  protocolId: string;
  platformId: string | null;
  platformLabel: string | null;
  needsKey: boolean;
  status: Any;
  ready: boolean;
};

export type EngineConnectionsSummary = {
  connections: Any[];
  items: EngineConnectionStatusItem[];
  readyConnections: EngineConnectionStatusItem[];
  missingConnections: EngineConnectionStatusItem[];
  readyCount: number;
  missingCount: number;
  totalCount: number;
  statusKind: EngineStatusKind;
};

export function isCredentialReady(status: Any | null | undefined): boolean {
  if (!status || typeof status !== 'object') return false;
  if (status.available === true) return true;
  return status.state === 'REMEMBERED' || status.state === 'SESSION';
}

export function normalizeCredentialMap(credStates: Any): Map<string, Any> {
  const map = new Map<string, Any>();
  if (Array.isArray(credStates)) {
    for (const row of credStates) {
      if (row && typeof row === 'object' && typeof row.connectionId === 'string') {
        map.set(row.connectionId, row);
      }
    }
  } else if (credStates && typeof credStates === 'object') {
    for (const [k, row] of Object.entries(credStates)) {
      if (row && typeof row === 'object') {
        const id = typeof (row as Any).connectionId === 'string' ? (row as Any).connectionId : k;
        map.set(id, { connectionId: id, ...(row as Any) });
      }
    }
  }
  return map;
}

export function connectionsForEngine(eng: EnginePreset, snapshot: Any | null | undefined): Any[] {
  const connections: Any[] = snapshot?.config?.connections ?? [];
  const platProtocols = new Set(
    (snapshot?.platforms ?? [])
      .filter((p: Any) => eng.platformIds.includes(p.id))
      .map((p: Any) => p.protocolId)
  );
  return connections.filter(c => !c.archivedAt && platProtocols.has(c.protocolId));
}

export function summarizeEngineConnections(
  eng: EnginePreset,
  snapshot: Any | null | undefined,
  credStates: Any
): EngineConnectionsSummary {
  const conns = connectionsForEngine(eng, snapshot);
  const credMap = normalizeCredentialMap(credStates);
  const platforms: Any[] = snapshot?.platforms ?? [];

  const rawItems: EngineConnectionStatusItem[] = conns.map(c => {
    const plat = platforms.find(p => p.protocolId === c.protocolId) ?? null;
    const needsKey =
      !eng.isLocal &&
      c.protocolId !== 'sd-webui-v1' &&
      c.authType !== 'NONE' &&
      c.credentialRequired !== false;
    const status = credMap.get(c.connectionId) ?? {
      connectionId: c.connectionId,
      state: 'EMPTY',
      available: false,
      remembered: false
    };
    const ready = !needsKey || isCredentialReady(status);
    return {
      connection: c,
      connectionId: c.connectionId,
      displayName: c.displayName || plat?.label || c.protocolId,
      label: c.displayName || plat?.label || c.protocolId,
      protocolId: c.protocolId,
      platformId: plat?.id ?? null,
      platformLabel: plat?.label ?? null,
      needsKey,
      status,
      ready
    };
  });

  // Disambiguate duplicate display names across protocols so users can tell G.O vs G.I apart
  const nameCounts = new Map<string, number>();
  for (const item of rawItems) {
    nameCounts.set(item.displayName, (nameCounts.get(item.displayName) ?? 0) + 1);
  }
  const items = rawItems.map(item => {
    if ((nameCounts.get(item.displayName) ?? 0) > 1) {
      const suffix = item.platformLabel || item.protocolId;
      return { ...item, label: `${item.displayName} (${suffix})` };
    }
    return item;
  });

  const readyConnections = items.filter(i => i.ready);
  const missingConnections = items.filter(i => !i.ready);
  const totalCount = items.length;
  const readyCount = readyConnections.length;
  const missingCount = missingConnections.length;

  let statusKind: EngineStatusKind;
  if (totalCount === 0) statusKind = 'unconfigured';
  else if (missingCount === 0) statusKind = 'ready';
  else if (readyCount > 0) statusKind = 'partial';
  else statusKind = 'missing';

  return {
    connections: conns,
    items,
    readyConnections,
    missingConnections,
    readyCount,
    missingCount,
    totalCount,
    statusKind
  };
}

export function findReusableConnection(
  snapshot: Any | null | undefined,
  tplPatch: Any,
  baseUrl: string
): Any | null {
  const connections: Any[] = snapshot?.config?.connections ?? [];
  const providers: Any[] = snapshot?.config?.providers ?? [];
  const routings: Any[] = snapshot?.config?.routings ?? [];
  const routeAvailability: Any = snapshot?.routeAvailability ?? {};

  const targetProtocolId = tplPatch.protocolId;
  const targetProtocolVersion = tplPatch.protocolVersion || '1';
  const targetAuthType = tplPatch.authType || 'BEARER';
  const targetCredentialRequired = targetAuthType !== 'NONE';
  const targetRegion = tplPatch.region || 'UNKNOWN';
  const targetKind = tplPatch.kind || 'ORIGINAL';
  const normalizedBase = baseUrl.trim().replace(/\/$/, '');

  return (
    connections.find(c => {
      if (c.archivedAt) return false;
      if (c.protocolId !== targetProtocolId) return false;
      if (c.protocolVersion !== targetProtocolVersion) return false;
      if (c.authType !== targetAuthType) return false;
      if (c.credentialRequired !== targetCredentialRequired) return false;
      if (c.adaptationStatus !== 'UNSUPPORTED') return false;
      if (c.region !== targetRegion) return false;
      if (String(c.baseUrl ?? '').replace(/\/$/, '') !== normalizedBase) return false;
      const prov = providers.find(pr => pr.providerId === c.providerId);
      if (!prov || prov.archivedAt || prov.kind !== targetKind) return false;
      const connRoutes = routings.filter(r => r.connectionId === c.connectionId);
      if (connRoutes.some(r => routeAvailability[r.routingId]?.configuration === 'HISTORICAL_ONLY')) {
        return false;
      }
      return true;
    }) ?? null
  );
}

export function configuredRecommendationKeys(
  eng: EnginePreset,
  snapshot: Any | null | undefined
): Set<string> {
  const out = new Set<string>();
  const conns = connectionsForEngine(eng, snapshot);
  const connById = new Map(conns.map(c => [c.connectionId, c]));
  const platforms: Any[] = snapshot?.platforms ?? [];
  const platIdByProto = new Map(platforms.map(p => [p.protocolId, p.id]));
  const models: Any[] = snapshot?.config?.models ?? [];
  const routings: Any[] = snapshot?.config?.routings ?? [];

  for (const r of routings) {
    if (r.archivedAt) continue;
    const c = connById.get(r.connectionId);
    if (!c) continue;
    const m = models.find(x => x.modelId === r.modelId);
    if (!m || m.archivedAt) continue;
    const platId = platIdByProto.get(c.protocolId);
    const wire = r.selector?.wireModelId ?? r.selector?.endpointId;
    if (platId && wire) {
      out.add(`${platId}|${wire}|${m.mediaKind}`);
    }
    if (platId && m.canonicalModel) {
      out.add(`${platId}|canonical:${m.canonicalModel}|${m.mediaKind}`);
    }
  }
  return out;
}

export function isDuplicateWireModel(
  snapshot: Any | null | undefined,
  connectionId: string,
  wireId: string,
  mediaKind: 'VIDEO' | 'IMAGE'
): boolean {
  const routings: Any[] = snapshot?.config?.routings ?? [];
  const models: Any[] = snapshot?.config?.models ?? [];
  const trimmed = wireId.trim();
  return routings.some(r => {
    if (r.archivedAt || r.connectionId !== connectionId) return false;
    const wire = r.selector?.wireModelId ?? r.selector?.endpointId;
    if (wire !== trimmed) return false;
    const m = models.find(x => x.modelId === r.modelId);
    return !!m && !m.archivedAt && m.mediaKind === mediaKind;
  });
}

export type QuickModelBuildInput = {
  snapshot: Any;
  engine: EnginePreset;
  selectedPlatformId: string;
  templateResult: Any;
  wireId: string;
  displayName?: string;
  mediaKind: 'VIDEO' | 'IMAGE';
  sdUrl: string;
  makeId: (prefix: string) => string;
};

export function resolveRecommendedModelPreset(
  engine: EnginePreset,
  selectedPlatformId: string,
  rawInput: string,
  mediaKind?: 'VIDEO' | 'IMAGE'
): RecommendedModelPreset | null {
  const key = rawInput.trim().toLowerCase();
  if (!key) return null;
  const candidates = engine.recommendedModels.filter(
    m => m.platformId === selectedPlatformId && (!mediaKind || m.mediaKind === mediaKind)
  );
  const pool = candidates.length ? candidates : engine.recommendedModels;
  return (
    pool.find(m => {
      if (!m.wireId || m.requiresEndpointId) return false;
      if (m.wireId.toLowerCase() === key) return true;
      if (m.displayName && m.displayName.toLowerCase() === key) return true;
      if (m.label.toLowerCase() === key) return true;
      if (Array.isArray(m.aliases) && m.aliases.some(a => a.toLowerCase() === key)) return true;
      return false;
    }) ?? null
  );
}

export type QuickModelBuildResult = {
  changeSet: Any;
  routingId: string;
  connectionId: string;
  providerId: string;
  modelId: string;
  wireModelId: string;
  displayName: string;
  mediaKind: 'VIDEO' | 'IMAGE';
  reusedConnection: boolean;
  connectionLabel: string;
};

export function buildQuickModelChangeSet({
  snapshot,
  engine,
  selectedPlatformId,
  templateResult,
  wireId,
  displayName,
  mediaKind,
  sdUrl,
  makeId
}: QuickModelBuildInput): QuickModelBuildResult {
  const rawInput = wireId.trim();
  if (!rawInput) {
    throw Object.assign(new Error('CONFIG_INVALID'), { code: 'CONFIG_INVALID' });
  }
  const missing: string[] = Array.isArray(templateResult?.missing) ? templateResult.missing : [];
  if (missing.length > 0) {
    throw Object.assign(new Error('PLATFORM_VARIABLE_MISSING'), {
      code: 'PLATFORM_VARIABLE_MISSING',
      missing
    });
  }
  const p = templateResult?.patch;
  if (!p || typeof p !== 'object') {
    throw Object.assign(new Error('PLATFORM_CONFIGURATION_UNSUPPORTED'), {
      code: 'PLATFORM_CONFIGURATION_UNSUPPORTED'
    });
  }

  const tplMeta =
    templateResult.template ??
    (snapshot?.platforms ?? []).find((x: Any) => x.id === selectedPlatformId) ??
    null;

  const allowedKinds: string[] = Array.isArray(tplMeta?.mediaKinds) ? tplMeta.mediaKinds : [];
  const effectiveMediaKind: 'VIDEO' | 'IMAGE' =
    allowedKinds.length === 1
      ? (allowedKinds[0] as 'VIDEO' | 'IMAGE')
      : allowedKinds.includes(mediaKind)
        ? mediaKind
        : ((p.mediaKind as 'VIDEO' | 'IMAGE') || mediaKind);

  const matchedPreset = resolveRecommendedModelPreset(engine, selectedPlatformId, rawInput, effectiveMediaKind);
  const trimmedWireId = matchedPreset ? matchedPreset.wireId : rawInput;
  const bpMeta = BYTEPLUS_CANONICAL_BY_PLATFORM[selectedPlatformId] ?? null;
  const resolvedDisplayName =
    (typeof displayName === 'string' && displayName.trim()) ||
    matchedPreset?.displayName ||
    (bpMeta && trimmedWireId.startsWith('ep-') ? bpMeta.displayName : null) ||
    trimmedWireId;

  const baseUrl = (engine.isLocal ? sdUrl : String(p.baseUrl ?? '')).trim();
  if (!baseUrl) {
    throw Object.assign(new Error('CONFIG_URL_UNSAFE'), { code: 'CONFIG_URL_UNSAFE' });
  }

  const authType = p.authType || 'BEARER';
  const credentialRequired = authType !== 'NONE';
  const region = p.region || 'UNKNOWN';
  const submitPath = tplMeta?.pathsByMediaKind?.[effectiveMediaKind] ?? p.path;

  const isEp = selectedPlatformId.startsWith('BP.') && trimmedWireId.startsWith('ep-');
  if (isEp && !BYTEPLUS_ENDPOINT_RE.test(trimmedWireId)) {
    throw Object.assign(new Error('BP_ENDPOINT_ID_INVALID'), { code: 'BP_ENDPOINT_ID_INVALID' });
  }
  const canonicalModel = bpMeta?.canonicalModel ?? null;
  const canonicalKnowledge = canonicalModel ? 'USER_DECLARED' : 'UNKNOWN';
  const selector = isEp
    ? {
        kind: 'ENDPOINT_ID',
        endpointId: trimmedWireId,
        declaredCanonicalModel: canonicalModel,
        bindingVerification: canonicalModel ? 'USER_DECLARED' : 'UNKNOWN'
      }
    : { kind: 'MODEL_ID', wireModelId: trimmedWireId };

  const existingConn = findReusableConnection(snapshot, p, baseUrl);
  if (existingConn && isDuplicateWireModel(snapshot, existingConn.connectionId, trimmedWireId, effectiveMediaKind)) {
    throw Object.assign(new Error('MODEL_ALREADY_EXISTS'), {
      code: 'MODEL_ALREADY_EXISTS',
      wireId: trimmedWireId
    });
  }

  const modelId = makeId('m');
  const routingId = makeId('r');

  if (existingConn) {
    const providerId = existingConn.providerId;
    const connectionId = existingConn.connectionId;
    const changeSet = {
      models: [
        {
          modelId,
          catalogProviderId: providerId,
          displayName: resolvedDisplayName,
          mediaKind: effectiveMediaKind,
          originProviderId: p.originProviderId || 'UNKNOWN',
          canonicalModel,
          canonicalKnowledge,
          modelVersion: 'UNKNOWN',
          lifecycle: 'UNKNOWN',
          templateRef: { templateId: p.templateId || 'UNKNOWN', templateRevision: '1', sourceRef: 'UNKNOWN' }
        }
      ],
      routings: [
        {
          routingId,
          connectionId,
          modelId,
          selector,
          operations: submitPath ? { submit: { method: 'POST', path: submitPath } } : {},
          adapterBinding: { adapterId: 'UNSUPPORTED', adapterVersion: '1' },
          regionBinding: existingConn.region,
          accountScope: p.accountScope || 'UNKNOWN',
          routeVersion: '1',
          verification: { implementation: 'UNSUPPORTED', accountEntitlement: 'UNKNOWN', realGeneration: 'NOT_RUN' }
        }
      ]
    };
    return {
      changeSet,
      routingId,
      connectionId,
      providerId,
      modelId,
      wireModelId: trimmedWireId,
      displayName: resolvedDisplayName,
      mediaKind: effectiveMediaKind,
      reusedConnection: true,
      connectionLabel: existingConn.displayName || tplMeta?.label || p.connectionName || engine.name
    };
  }

  const providerId = makeId('p');
  const connectionId = makeId('c');
  const connectionLabel = tplMeta?.label || p.connectionName || engine.name;
  const changeSet = {
    providers: [
      {
        providerId,
        displayName: p.providerName || engine.name,
        kind: p.kind || 'ORIGINAL',
        identitySource: 'USER',
        identityVerification: 'USER_DECLARED'
      }
    ],
    connections: [
      {
        connectionId,
        providerId,
        displayName: connectionLabel,
        baseUrl,
        region,
        protocolId: p.protocolId,
        protocolVersion: p.protocolVersion || '1',
        authType,
        credentialRequired,
        adaptationStatus: 'UNSUPPORTED'
      }
    ],
    models: [
      {
        modelId,
        catalogProviderId: providerId,
        displayName: resolvedDisplayName,
        mediaKind: effectiveMediaKind,
        originProviderId: p.originProviderId || 'UNKNOWN',
        canonicalModel,
        canonicalKnowledge,
        modelVersion: 'UNKNOWN',
        lifecycle: 'UNKNOWN',
        templateRef: { templateId: p.templateId || 'UNKNOWN', templateRevision: '1', sourceRef: 'UNKNOWN' }
      }
    ],
    routings: [
      {
        routingId,
        connectionId,
        modelId,
        selector,
        operations: submitPath ? { submit: { method: 'POST', path: submitPath } } : {},
        adapterBinding: { adapterId: 'UNSUPPORTED', adapterVersion: '1' },
        regionBinding: region,
        accountScope: p.accountScope || 'UNKNOWN',
        routeVersion: '1',
        verification: { implementation: 'UNSUPPORTED', accountEntitlement: 'UNKNOWN', realGeneration: 'NOT_RUN' }
      }
    ]
  };

  return {
    changeSet,
    routingId,
    connectionId,
    providerId,
    modelId,
    wireModelId: trimmedWireId,
    displayName: resolvedDisplayName,
    mediaKind: effectiveMediaKind,
    reusedConnection: false,
    connectionLabel
  };
}
