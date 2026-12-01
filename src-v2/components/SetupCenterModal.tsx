import React, { useEffect, useState } from 'react';
import {
  X,
  KeyRound,
  Plus,
  Check,
  Copy,
  Sun,
  Moon,
  Sparkles,
  Cpu,
  HardDrive,
  SlidersHorizontal,
  Keyboard,
  RefreshCw,
  Box
} from 'lucide-react';
import { ui, useUiLocale, sanitizeUiDetails } from '../../shared/ui-locale.mjs';
import { LanguageSwitch } from '../../src/LanguageSwitch.mjs';
import { api, unwrap, uid, type Any } from '../api';

type SetupTab = 'engines' | 'agent' | 'general';

type SetupCenterModalProps = {
  open: boolean;
  initialTab: SetupTab;
  theme: 'dark' | 'light';
  state: Any;
  onClose: () => void;
  onTheme: (t: 'dark' | 'light') => void;
  onOpenLegacyModels: () => void;
  onOpenShortcuts: () => void;
  onOpenBackups: () => void;
  onBytePlusConnect: () => void;
  onNotify: (msg: string, error?: boolean) => void;
};

type EnginePreset = {
  id: string;
  name: string;
  desc: string;
  platformIds: string[];
  recommendedModels: { wireId: string; label: string; mediaKind: 'VIDEO' | 'IMAGE'; platformId: string }[];
  isLocal?: boolean;
};

const ENGINE_CARDS: EnginePreset[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    desc: '支持文生图、首帧/首尾帧/多参考图生视频，速度快、理解准确。',
    platformIds: ['G.O', 'G.I'],
    recommendedModels: [
      { wireId: 'gemini-omni-1.2-flash', label: 'Gemini 1.2 视频（首帧/多图/15s）', mediaKind: 'VIDEO', platformId: 'G.O' },
      { wireId: 'gemini-3.1-flash-image', label: 'Gemini 3.1 生图', mediaKind: 'IMAGE', platformId: 'G.I' }
    ]
  },
  {
    id: 'byteplus',
    name: '即梦 / BytePlus',
    desc: 'Seedance 2.5 视频与 Seedream 高清生图，适合影视分镜与参考视频。',
    platformIds: ['BP.V', 'BP.I'],
    recommendedModels: [
      { wireId: 'seedance-2-5', label: 'Seedance 2.5 视频（需填 Endpoint/Model ID）', mediaKind: 'VIDEO', platformId: 'BP.V' },
      { wireId: 'seedream-4-0', label: 'Seedream 生图', mediaKind: 'IMAGE', platformId: 'BP.I' }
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

export function SetupCenterModal({
  open,
  initialTab,
  theme,
  state,
  onClose,
  onTheme,
  onOpenLegacyModels,
  onOpenShortcuts,
  onOpenBackups,
  onNotify
}: SetupCenterModalProps) {
  useUiLocale(React);
  const [tab, setTab] = useState<SetupTab>(initialTab);
  const [snapshot, setSnapshot] = useState<Any | null>(null);
  const [credStates, setCredStates] = useState<Any[]>([]);
  const [addingEngine, setAddingEngine] = useState<EnginePreset | null>(null);
  const [selectedPlatformId, setSelectedPlatformId] = useState('');
  const [wireId, setWireId] = useState('');
  const [mediaKind, setMediaKind] = useState<'VIDEO' | 'IMAGE'>('VIDEO');
  const [regionVar, setRegionVar] = useState('');
  const [workspaceVar, setWorkspaceVar] = useState('');
  const [sdUrl, setSdUrl] = useState('http://127.0.0.1:7860');
  const [sdModels, setSdModels] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Agent tab state
  const [mcpInfo, setMcpInfo] = useState<Any | null>(null);
  const [assistantName, setAssistantName] = useState('Antigravity');
  const [mcpConfigJson, setMcpConfigJson] = useState<Any | null>(null);
  const [copied, setCopied] = useState(false);
  const [blenderInfo, setBlenderInfo] = useState<Any | null>(null);
  const [blenderChecking, setBlenderChecking] = useState(false);
  const [previzCopied, setPrevizCopied] = useState(false);

  const checkBlender = async () => {
    if (!api.blenderStatus) return;
    setBlenderChecking(true);
    try {
      const info = await unwrap(api.blenderStatus());
      setBlenderInfo(info);
    } catch {
      setBlenderInfo(null);
    } finally {
      setBlenderChecking(false);
    }
  };

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  const loadData = async () => {
    try {
      const [s, creds, mcp] = await Promise.all([
        unwrap(api.apiUiRead()),
        api.apiUiCredentialStatus ? unwrap(api.apiUiCredentialStatus()) : Promise.resolve([]),
        api.mcpClientSettings ? unwrap(api.mcpClientSettings()) : Promise.resolve(null)
      ]);
      setSnapshot(s);
      setCredStates(creds ?? []);
      setMcpInfo(mcp);
    } catch {}
  };

  useEffect(() => {
    if (!open) return;
    setAddingEngine(null);
    setMcpConfigJson(null);
    void loadData();
  }, [open]);

  useEffect(() => {
    if (!open || tab !== 'agent') return;
    void checkBlender();
  }, [open, tab]);

  if (!open) return null;

  const connections: Any[] = snapshot?.config?.connections ?? [];
  const routings: Any[] = snapshot?.config?.routings ?? [];
  const models: Any[] = snapshot?.config?.models ?? [];

  function connectionsForEngine(eng: EnginePreset) {
    const platProtocols = new Set(
      (snapshot?.platforms ?? [])
        .filter((p: Any) => eng.platformIds.includes(p.id))
        .map((p: Any) => p.protocolId)
    );
    return connections.filter(c => platProtocols.has(c.protocolId));
  }

  function startAddEngine(eng: EnginePreset) {
    setAddingEngine(eng);
    setSdModels([]);
    setRegionVar('');
    setWorkspaceVar('');
    if (eng.recommendedModels.length > 0) {
      const first = eng.recommendedModels[0];
      setSelectedPlatformId(first.platformId);
      setWireId(first.wireId);
      setMediaKind(first.mediaKind);
    } else {
      setSelectedPlatformId(eng.platformIds[0]);
      setWireId('');
      setMediaKind('IMAGE');
    }
  }

  async function saveQuickModel() {
    if (!addingEngine || !snapshot || !wireId.trim()) return;
    setSaving(true);
    try {
      const vars: Any = {};
      if (regionVar) vars.region = regionVar;
      if (workspaceVar) vars.workspace = workspaceVar;
      const tpl = await unwrap(
        api.apiUiTemplate({
          platformId: selectedPlatformId,
          variables: vars,
          connectionCount: connections.length + (snapshot.localDrafts?.length ?? 0)
        })
      );
      const p = tpl.patch;
      const baseUrl = addingEngine.isLocal ? sdUrl.trim() : p.baseUrl;
      const providerId = uid('p');
      const connectionId = uid('c');
      const modelId = uid('m');
      const routingId = uid('r');
      const isEp = selectedPlatformId.startsWith('BP.') && wireId.trim().startsWith('ep-');
      const selector = isEp
        ? { kind: 'ENDPOINT_ID', endpointId: wireId.trim(), declaredCanonicalModel: null, bindingVerification: 'UNKNOWN' }
        : { kind: 'MODEL_ID', wireModelId: wireId.trim() };

      const changeSet = {
        providers: [
          {
            providerId,
            displayName: p.providerName || addingEngine.name,
            kind: p.kind || 'ORIGINAL',
            identitySource: 'USER',
            identityVerification: 'USER_DECLARED'
          }
        ],
        connections: [
          {
            connectionId,
            providerId,
            displayName: p.connectionName || addingEngine.name,
            baseUrl,
            region: p.region || 'UNKNOWN',
            protocolId: p.protocolId,
            protocolVersion: p.protocolVersion || '1',
            authType: p.authType || 'BEARER',
            credentialRequired: (p.authType || 'BEARER') !== 'NONE',
            adaptationStatus: 'PARTIAL'
          }
        ],
        models: [
          {
            modelId,
            catalogProviderId: providerId,
            displayName: wireId.trim(),
            mediaKind,
            originProviderId: p.originProviderId || 'UNKNOWN',
            canonicalModel: null,
            canonicalKnowledge: 'UNKNOWN',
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
            operations: p.path ? { submit: { method: 'POST', path: p.path } } : {},
            adapterBinding: { adapterId: 'UNSUPPORTED', adapterVersion: '1' },
            regionBinding: p.region || 'UNKNOWN',
            accountScope: 'UNKNOWN',
            routeVersion: '1',
            verification: { implementation: 'UNSUPPORTED', accountEntitlement: 'UNKNOWN', realGeneration: 'NOT_RUN' }
          }
        ]
      };

      await unwrap(
        api.apiUiSave({
          expectedRevision: snapshot.revision,
          change: changeSet,
          defaults: { [routingId]: {} }
        })
      );
      window.dispatchEvent(new Event('api-ui-config-changed'));
      setAddingEngine(null);
      await loadData();
      onNotify(
        addingEngine.isLocal
          ? ui('已添加 {model}！可直接回画布使用', { model: wireId.trim() })
          : ui('已添加 {model}！请点击「管理本机密钥」粘贴 API Key', { model: wireId.trim() })
      );
    } catch (e: any) {
      onNotify(ui(e.message ?? '添加模型失败，请检查必填项或使用高级设置'), true);
    } finally {
      setSaving(false);
    }
  }

  async function discoverSd() {
    setSaving(true);
    try {
      const list = await unwrap(api.apiUiSdCheckpoints({ baseUrl: sdUrl.trim() }));
      setSdModels(list ?? []);
      if (list?.[0] && !wireId) setWireId(list[0]);
      onNotify(
        list?.length
          ? ui('已发现 {count} 个本机模型', { count: list.length })
          : ui('本机服务已连接，但暂无模型')
      );
    } catch (e: any) {
      onNotify(ui('未检测到本机 Stable Diffusion 服务，请确认已开启 --api'), true);
    } finally {
      setSaving(false);
    }
  }

  async function createAssistantConnection() {
    if (!assistantName.trim()) return;
    setSaving(true);
    try {
      const r = await unwrap(
        api.mcpConnectionCreate({
          name: assistantName.trim(),
          permission: 'operate',
          workspace: true,
          projectIds: [],
          allowLaunch: true,
          untilRevoked: true
        })
      );
      if (!r.canceled) {
        setMcpConfigJson(r.configuration);
        await loadData();
        onNotify(ui('已生成 AI 助手授权！复制下方配置交给你的 AI 助手即可'));
      }
    } catch (e: any) {
      onNotify(ui(e.message ?? '生成授权失败'), true);
    } finally {
      setSaving(false);
    }
  }

  const activePlatformMeta = (snapshot?.platforms ?? []).find((p: Any) => p.id === selectedPlatformId);

  return (
    <div className="v2-overlay" onClick={onClose}>
      <div
        className="v2-modal"
        data-v2-modal="setup"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-label={ui('设置中心')}
      >
        <header className="v2-modal-head">
          <div>
            <h2>{ui('设置中心')}</h2>
            <p className="v2-muted" style={{ fontSize: 12 }}>
              {ui('选好创作引擎填密钥、一键接入 AI 助手、随时切换浅暗外观。')}
            </p>
          </div>
          <button
            type="button"
            className="v2-ghost"
            data-v2-action="close-setup"
            onClick={onClose}
            aria-label={ui('关闭设置')}
          >
            <X size={16} />
          </button>
        </header>

        <nav className="v2-modal-tabs" role="tablist">
          <button
            type="button"
            data-v2-tab="engines"
            className={'v2-tab-btn' + (tab === 'engines' ? ' is-active' : '')}
            onClick={() => setTab('engines')}
          >
            <Cpu size={14} />
            <span>{ui('创作引擎与密钥')}</span>
          </button>
          <button
            type="button"
            data-v2-tab="agent"
            className={'v2-tab-btn' + (tab === 'agent' ? ' is-active' : '')}
            onClick={() => setTab('agent')}
          >
            <Sparkles size={14} />
            <span>{ui('AI 助手接入')}</span>
          </button>
          <button
            type="button"
            data-v2-tab="general"
            className={'v2-tab-btn' + (tab === 'general' ? ' is-active' : '')}
            onClick={() => setTab('general')}
          >
            <SlidersHorizontal size={14} />
            <span>{ui('外观、备份与通用')}</span>
          </button>
        </nav>

        <div className="v2-modal-body">
          {/* TAB 1: ZERO-JARGON ENGINE CARDS */}
          {tab === 'engines' && (
            <>
              {addingEngine ? (
                <div className="v2-engine-card is-ready" style={{ gap: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{ui('添加 {engine} 模型', { engine: ui(addingEngine.name) })}</strong>
                    <button type="button" className="v2-ghost" onClick={() => setAddingEngine(null)}>
                      {ui('返回厂商列表')}
                    </button>
                  </div>

                  {addingEngine.recommendedModels.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <span className="v2-muted" style={{ fontSize: 12 }}>{ui('快速点选推荐模型：')}</span>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {addingEngine.recommendedModels.map(m => (
                          <button
                            type="button"
                            key={m.wireId}
                            className={wireId === m.wireId ? 'v2-primary' : ''}
                            style={{ fontSize: 12 }}
                            onClick={() => {
                              setSelectedPlatformId(m.platformId);
                              setWireId(m.wireId);
                              setMediaKind(m.mediaKind);
                            }}
                          >
                            {ui(m.label)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {addingEngine.isLocal && (
                    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                      <label style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                        <span className="v2-muted">{ui('本机 WebUI 地址')}</span>
                        <input value={sdUrl} onChange={e => setSdUrl(e.target.value)} />
                      </label>
                      <button type="button" disabled={saving} onClick={() => void discoverSd()}>
                        {ui('读取本机模型')}
                      </button>
                    </div>
                  )}

                  {sdModels.length > 0 && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      <span className="v2-muted">{ui('选择已安装的本机模型')}</span>
                      <select value={wireId} onChange={e => setWireId(e.target.value)}>
                        {sdModels.map(t => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                    <span className="v2-muted">{ui('模型名称 / 标识')}</span>
                    <input
                      value={wireId}
                      placeholder={ui('例如：gemini-omni-1.2-flash 或平台提供的模型 ID')}
                      onChange={e => setWireId(e.target.value)}
                    />
                  </label>

                  {activePlatformMeta?.required?.includes('region') && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      <span className="v2-muted">{ui('服务地区')}</span>
                      <select value={regionVar} onChange={e => setRegionVar(e.target.value)}>
                        <option value="">{ui('请选择开通地区…')}</option>
                        {(activePlatformMeta.regionOptions ?? []).map((r: string) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </label>
                  )}

                  {activePlatformMeta?.required?.includes('workspace') && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      <span className="v2-muted">{ui('业务空间 ID（Workspace ID）')}</span>
                      <input value={workspaceVar} onChange={e => setWorkspaceVar(e.target.value)} />
                    </label>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button type="button" onClick={() => setAddingEngine(null)}>{ui('取消')}</button>
                    <button
                      type="button"
                      className="v2-primary"
                      disabled={saving || !wireId.trim()}
                      onClick={() => void saveQuickModel()}
                    >
                      <Check size={14} />
                      <span>{saving ? ui('保存中…') : ui('保存模型')}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="v2-engine-grid">
                    {ENGINE_CARDS.map(eng => {
                      const conns = connectionsForEngine(eng);
                      const hasKey = eng.isLocal
                        ? conns.length > 0
                        : conns.some(
                            c => credStates.find(x => x.connectionId === c.connectionId)?.state === 'SAVED'
                          );
                      const engineModels = routings
                        .filter(r => conns.some(c => c.connectionId === r.connectionId))
                        .map(r => models.find(m => m.modelId === r.modelId)?.displayName)
                        .filter(Boolean);

                      return (
                        <div
                          key={eng.id}
                          className={'v2-engine-card' + (hasKey ? ' is-ready' : '')}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <strong style={{ fontSize: 14 }}>{ui(eng.name)}</strong>
                              <span
                                className={
                                  'v2-badge ' +
                                  (hasKey ? 'is-ok' : conns.length ? 'is-warn' : '')
                                }
                              >
                                {hasKey ? ui('已就绪') : conns.length ? ui('需填密钥') : ui('未配置')}
                              </span>
                            </div>
                            <p className="v2-muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                              {ui(eng.desc)}
                            </p>
                            {engineModels.length > 0 && (
                              <div style={{ fontSize: 11.5 }} className="v2-muted">
                                {engineModels.length > 2
                                  ? ui('已添：{models} 等 {count} 个', {
                                      models: engineModels.slice(0, 2).join(', '),
                                      count: engineModels.length
                                    })
                                  : ui('已添：{models}', { models: engineModels.slice(0, 2).join(', ') })}
                              </div>
                            )}
                          </div>

                          <div style={{ display: 'flex', gap: 6 }}>
                            {!eng.isLocal && conns[0] && (
                              <button
                                type="button"
                                style={{ flex: 1, fontSize: 12 }}
                                className={!hasKey ? 'v2-primary' : ''}
                                onClick={async () => {
                                  try {
                                    await unwrap(api.apiUiCredentialOpen({ connectionId: conns[0].connectionId }));
                                    await loadData();
                                  } catch (e: any) {
                                    onNotify(ui(e.message ?? '无法打开密钥窗口'), true);
                                  }
                                }}
                              >
                                <KeyRound size={13} />
                                <span>{hasKey ? ui('管理密钥') : ui('填入密钥')}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              style={{ flex: 1, fontSize: 12 }}
                              className={!conns.length ? 'v2-primary' : ''}
                              onClick={() => startAddEngine(eng)}
                            >
                              <Plus size={13} />
                              <span>{conns.length ? ui('添加模型') : ui('一键启用')}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 4 }}>
                    <span className="v2-muted" style={{ fontSize: 12 }}>
                      {ui('所有 API 密钥只加密保存在你的本机系统保险库中，绝不上传第三方。')}
                    </span>
                    <button
                      type="button"
                      className="v2-ghost"
                      data-v2-action="open-legacy-models"
                      style={{ fontSize: 12 }}
                      onClick={() => {
                        onClose();
                        onOpenLegacyModels();
                      }}
                    >
                      {ui('高级模型管理 / 历史记录 →')}
                    </button>
                  </div>
                </>
              )}
            </>
          )}

          {/* TAB 2: ZERO-JARGON AI ASSISTANT CONNECTION */}
          {tab === 'agent' && (
            <>
              <div className="v2-engine-card">
                <strong>{ui('授权一个本机 AI 助手帮你操作画布')}</strong>
                <p className="v2-muted" style={{ fontSize: 12.5 }}>
                  {ui('授权后，你可以在 Antigravity、Codex 或 Claude 中直接用自然语言让它建分镜、写提示词、整理素材；真正发起扣费生成或保存项目时，仍必须由你点头确认。')}
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <input
                    style={{ flex: 1, minWidth: 180 }}
                    value={assistantName}
                    placeholder={ui('给这个 AI 助手起个名字，如 Antigravity')}
                    onChange={e => setAssistantName(e.target.value)}
                  />
                  <button
                    type="button"
                    className="v2-primary"
                    disabled={saving || !assistantName.trim()}
                    onClick={() => void createAssistantConnection()}
                  >
                    <Sparkles size={14} />
                    <span>{ui('一键生成授权')}</span>
                  </button>
                </div>
              </div>

              {mcpConfigJson && (
                <div className="v2-engine-card is-ready">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{ui('把下面这段连接配置粘贴给你的 AI 助手即可')}</strong>
                    <button
                      type="button"
                      className="v2-primary"
                      style={{ fontSize: 12 }}
                      onClick={() => {
                        void navigator.clipboard?.writeText(JSON.stringify(mcpConfigJson, null, 2));
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }}
                    >
                      {copied ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copied ? ui('已复制') : ui('一键复制')}</span>
                    </button>
                  </div>
                  <textarea
                    readOnly
                    rows={6}
                    style={{ fontFamily: 'Consolas, monospace', fontSize: 11.5 }}
                    value={JSON.stringify(mcpConfigJson, null, 2)}
                  />
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <strong style={{ fontSize: 13 }}>{ui('已授权的 AI 助手')}</strong>
                {(mcpInfo?.clients ?? []).length > 0 ? (
                  ((mcpInfo?.clients ?? []) as Any[]).map(c => (
                    <div
                      key={c.id}
                      className="v2-engine-card"
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 14px'
                      }}
                    >
                      <div>
                        <strong>{c.name}</strong>
                        <span className={'v2-badge ' + (!c.revoked && !c.expired ? 'is-ok' : '')} style={{ marginLeft: 8 }}>
                          {c.revoked ? ui('已撤销') : c.expired ? ui('已到期') : ui('有效')}
                        </span>
                      </div>
                      {!c.revoked && (
                        <div style={{ display: 'flex', gap: 6 }}>
                          {c.configuration && (
                            <button type="button" style={{ fontSize: 12 }} onClick={() => setMcpConfigJson(c.configuration)}>
                              {ui('查看配置')}
                            </button>
                          )}
                          <button
                            type="button"
                            className="v2-danger"
                            style={{ fontSize: 12 }}
                            disabled={saving}
                            onClick={async () => {
                              setSaving(true);
                              try {
                                await unwrap(api.mcpConnectionRevoke({ id: c.id }));
                                setMcpConfigJson(null);
                                await loadData();
                                onNotify(ui('已撤销「{name}」的访问权限', { name: c.name }));
                              } finally {
                                setSaving(false);
                              }
                            }}
                          >
                            {ui('撤销授权')}
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  <p className="v2-muted" style={{ fontSize: 12.5 }}>
                    {ui('还没有授权任何 AI 助手，点上方「一键生成授权」即可开始。')}
                  </p>
                )}
              </div>

              {/* Optional 3D Motion Previz Extension (Blender) */}
              <div className="v2-engine-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Box size={15} style={{ color: 'var(--v2-accent)' }} />
                    <span>{ui('3D 动态预演扩展（Blender，选配）')}</span>
                  </strong>
                  <span className={'v2-badge ' + (blenderInfo?.installed ? 'is-ok' : '')}>
                    {blenderChecking
                      ? ui('检测中…')
                      : blenderInfo?.installed
                        ? ui('已检测到 Blender {version}', { version: blenderInfo.version })
                        : ui('未检测到本机 Blender（选配）')}
                  </span>
                </div>
                <p className="v2-muted" style={{ fontSize: 12.5 }}>
                  {ui('可选安装免费开源 Blender，让你的 AI 助手在本地渲染白模运镜 MP4 并通过受控交接盒直接导入画布；未安装不影响工作台任何核心功能。')}
                </p>
                {!blenderChecking && blenderInfo && !blenderInfo.installed && (
                  <p className="v2-muted" style={{ fontSize: 12 }}>
                    {ui('安装方式：终端运行 {cmd}，或前往 blender.org 下载。', {
                      cmd: blenderInfo.installCommand
                    })}
                  </p>
                )}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    style={{ fontSize: 12 }}
                    disabled={blenderChecking}
                    onClick={() => void checkBlender()}
                  >
                    <RefreshCw size={12} />
                    <span>{ui('重新检测')}</span>
                  </button>
                  <button
                    type="button"
                    className="v2-primary"
                    style={{ fontSize: 12 }}
                    onClick={() => {
                      const prompt = ui(
                        '请先调用 AICG MCP 的 canvas_dropoff_info 获取本会话交接盒目录，按 skills/aicg-blender-previz/SKILL.md 规范使用本机 Blender 渲染 5 秒 24fps clay 720p（1280x720）白模运镜 MP4 及第 0 帧 PNG，调用 canvas_dropoff_stage 通过 Seedance 2.5 合规预检后，用 canvas_context_execute (import_uploads) 导入当前画布。'
                      );
                      void navigator.clipboard?.writeText(prompt);
                      setPrevizCopied(true);
                      onNotify(ui('已复制预演指令'));
                      setTimeout(() => setPrevizCopied(false), 2000);
                    }}
                  >
                    {previzCopied ? <Check size={12} /> : <Copy size={12} />}
                    <span>{previzCopied ? ui('已复制预演指令') : ui('一键复制预演指令')}</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* TAB 3: THEME (A DARK + B LIGHT), LANGUAGE, BACKUPS */}
          {tab === 'general' && (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <strong style={{ fontSize: 13 }}>{ui('外观风格（一键切换）')}</strong>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <button
                    type="button"
                    className={'v2-engine-card' + (theme === 'dark' ? ' is-ready' : '')}
                    style={{ textAlign: 'left', alignItems: 'flex-start', height: 'auto' }}
                    onClick={() => onTheme('dark')}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Moon size={16} />
                      <strong>{ui('A · LibTV 极简暗色磨砂')}</strong>
                    </div>
                    <small className="v2-muted">{ui('深炭黑画布 + 玻璃底部条 + 翠绿强调，更突出画面色彩。')}</small>
                  </button>

                  <button
                    type="button"
                    className={'v2-engine-card' + (theme === 'light' ? ' is-ready' : '')}
                    style={{ textAlign: 'left', alignItems: 'flex-start', height: 'auto' }}
                    onClick={() => onTheme('light')}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Sun size={16} />
                      <strong>{ui('B · Lovart 极简浅色画室')}</strong>
                    </div>
                    <small className="v2-muted">{ui('瓷白留白画布 + 轻盈卡片阴影，清爽高亲和力。')}</small>
                  </button>
                </div>
              </div>

              <div className="v2-engine-card" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <div>
                  <strong>{ui('界面语言')}</strong>
                  <p className="v2-muted" style={{ fontSize: 12 }}>{ui('支持简体中文与 English 实时切换。')}</p>
                </div>
                <LanguageSwitch />
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenBackups();
                  }}
                >
                  <HardDrive size={14} />
                  <span>{ui('手动备份与恢复')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenShortcuts();
                  }}
                >
                  <Keyboard size={14} />
                  <span>{ui('快捷键设置')}</span>
                </button>
              </div>

              <details style={{ marginTop: 4 }}>
                <summary className="v2-muted" style={{ cursor: 'pointer', fontSize: 12 }}>
                  {ui('诊断信息（仅排查问题时查看，敏感信息已脱敏）')}
                </summary>
                <pre
                  style={{
                    marginTop: 8,
                    padding: 10,
                    borderRadius: 10,
                    background: 'var(--v2-raised)',
                    fontSize: 11,
                    maxHeight: 180,
                    overflow: 'auto'
                  }}
                >
                  {sanitizeUiDetails({
                    environment: state?.workbench,
                    libraryRevision: state?.libraryRevision,
                    savedRevision: state?.savedRevision,
                    projectId: state?.graph?.projectId
                  })}
                </pre>
              </details>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
