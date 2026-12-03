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
import { api, unwrap, uid, copyText, type Any } from '../api';
import {
  ENGINE_CARDS,
  BYTEPLUS_ENDPOINT_RE,
  buildQuickModelChangeSet,
  configuredRecommendationKeys,
  findReusableConnection,
  summarizeEngineConnections,
  type EnginePreset
} from './setup-engine-helpers';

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
  const [projectVar, setProjectVar] = useState('');
  const [sdUrl, setSdUrl] = useState('http://127.0.0.1:7860');
  const [sdModels, setSdModels] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [modalNotice, setModalNotice] = useState<{ text: string; error: boolean } | null>(null);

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
    } catch (e: any) {
      setModalNotice({ text: ui(e?.message ?? '读取本机配置失败，请点击刷新重试'), error: true });
    }
  };

  useEffect(() => {
    if (!open) return;
    setAddingEngine(null);
    setMcpConfigJson(null);
    setFormError(null);
    setModalNotice(null);
    void loadData();
    const offCred = api.onCredentialStatusUpdated?.(() => {
      void loadData();
    });
    const onFocus = () => {
      void loadData();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      offCred?.();
      window.removeEventListener('focus', onFocus);
    };
  }, [open]);

  useEffect(() => {
    if (!open || tab !== 'agent') return;
    void checkBlender();
  }, [open, tab]);

  if (!open) return null;

  const connections: Any[] = snapshot?.config?.connections ?? [];
  const routings: Any[] = snapshot?.config?.routings ?? [];
  const models: Any[] = snapshot?.config?.models ?? [];

  function formatSetupError(e: any): string {
    if (e?.code === 'PLATFORM_VARIABLE_MISSING' && Array.isArray(e.missing)) {
      const names = e.missing.map((k: string) =>
        k === 'workspace'
          ? ui('业务空间 ID（Workspace ID）')
          : k === 'region'
            ? ui('服务地区')
            : k === 'project'
              ? ui('项目 ID')
              : k
      );
      return ui('请先补充必填项：{fields}', { fields: names.join(' / ') });
    }
    if (e?.code === 'MODEL_ALREADY_EXISTS') {
      return ui('模型「{model}」已存在于当前连接中，无需重复添加。', { model: e.wireId || wireId.trim() });
    }
    if (e?.code === 'BP_ENDPOINT_ID_INVALID') {
      return ui('BytePlus 需要以 ep- 开头的 ModelArk Endpoint ID（例如 ep-2026xxxx-xxxx）');
    }
    const codeMsg = e?.code ? snapshot?.messages?.[e.code] : null;
    if (typeof codeMsg === 'string' && codeMsg.trim()) return ui(codeMsg);
    if (typeof e?.message === 'string' && e.message.trim() && !/^[A-Z0-9_]+$/.test(e.message.trim())) {
      return ui(e.message);
    }
    const fallback = ui('添加模型失败，请检查必填项或使用高级设置');
    return e?.code ? `${fallback} (${e.code})` : fallback;
  }

  function startAddEngine(eng: EnginePreset) {
    setAddingEngine(eng);
    setFormError(null);
    setModalNotice(null);
    setSdModels([]);
    setRegionVar('');
    setWorkspaceVar('');
    setProjectVar('');
    if (eng.recommendedModels.length > 0) {
      const existing = configuredRecommendationKeys(eng, snapshot);
      const next =
        eng.recommendedModels.find(m =>
          m.requiresEndpointId && m.canonicalModel
            ? !existing.has(`${m.platformId}|canonical:${m.canonicalModel}|${m.mediaKind}`)
            : !existing.has(`${m.platformId}|${m.wireId}|${m.mediaKind}`)
        ) ?? eng.recommendedModels[0];
      setSelectedPlatformId(next.platformId);
      setWireId(next.wireId);
      setMediaKind(next.mediaKind);
    } else {
      setSelectedPlatformId(eng.platformIds[0]);
      setWireId('');
      setMediaKind('IMAGE');
    }
  }

  async function openCredentialWindow(connectionId: string) {
    setModalNotice(null);
    try {
      await unwrap(api.apiUiCredentialOpen({ connectionId }));
      await loadData();
    } catch (e: any) {
      const msg = formatSetupError(e);
      setModalNotice({ text: msg, error: true });
      onNotify(msg, true);
    }
  }

  async function saveQuickModel() {
    if (!addingEngine) return;
    if (!wireId.trim()) {
      const msg = selectedPlatformId.startsWith('BP.')
        ? ui('BytePlus 需要以 ep- 开头的 ModelArk Endpoint ID（例如 ep-2026xxxx-xxxx）')
        : ui('请先填写模型名称 / 标识');
      setFormError(msg);
      onNotify(msg, true);
      return;
    }
    if (selectedPlatformId.startsWith('BP.') && !BYTEPLUS_ENDPOINT_RE.test(wireId.trim())) {
      const msg = ui('BytePlus 需要以 ep- 开头的 ModelArk Endpoint ID（例如 ep-2026xxxx-xxxx）');
      setFormError(msg);
      onNotify(msg, true);
      return;
    }
    if (!snapshot) {
      const msg = ui('正在读取本地配置…');
      setFormError(msg);
      onNotify(msg, true);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const vars: Any = {};
      if (regionVar.trim()) vars.region = regionVar.trim();
      if (workspaceVar.trim()) vars.workspace = workspaceVar.trim();
      if (projectVar.trim()) vars.project = projectVar.trim();
      const tpl = await unwrap(
        api.apiUiTemplate({
          platformId: selectedPlatformId,
          variables: vars,
          connectionCount: connections.length + (snapshot.localDrafts?.length ?? 0)
        })
      );
      const built = buildQuickModelChangeSet({
        snapshot,
        engine: addingEngine,
        selectedPlatformId,
        templateResult: tpl,
        wireId,
        mediaKind,
        sdUrl,
        makeId: uid
      });

      await unwrap(
        api.apiUiSave({
          expectedRevision: snapshot.revision,
          change: built.changeSet,
          defaults: { [built.routingId]: {} }
        })
      );
      window.dispatchEvent(new Event('api-ui-config-changed'));
      const savedModel = built.displayName || built.wireModelId;
      const isLocal = !!addingEngine.isLocal;
      setAddingEngine(null);
      setFormError(null);
      await loadData();
      const successMsg = isLocal
        ? ui('已添加 {model}！可直接回画布使用', { model: savedModel })
        : built.reusedConnection
          ? ui('已添加 {model}！（已复用「{connection}」的现有密钥，可直接回画布使用）', {
              model: savedModel,
              connection: built.connectionLabel
            })
          : ui('已添加 {model}！请点击「填入密钥」为「{connection}」粘贴 API Key', {
              model: savedModel,
              connection: built.connectionLabel
            });
      setModalNotice({ text: successMsg, error: false });
      onNotify(successMsg);
    } catch (e: any) {
      const msg = formatSetupError(e);
      setFormError(msg);
      onNotify(msg, true);
    } finally {
      setSaving(false);
    }
  }

  async function discoverSd() {
    setSaving(true);
    setFormError(null);
    try {
      const list = await unwrap(api.apiUiSdCheckpoints({ baseUrl: sdUrl.trim() }));
      setSdModels(list ?? []);
      if (list?.[0] && !wireId) setWireId(list[0]);
      onNotify(
        list?.length
          ? ui('已发现 {count} 个本机模型', { count: list.length })
          : ui('本机服务已连接，但暂无模型')
      );
    } catch {
      const msg = ui('未检测到本机 Stable Diffusion 服务，请确认已开启 --api');
      setFormError(msg);
      onNotify(msg, true);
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
        window.dispatchEvent(new Event('api-ui-config-changed'));
        onNotify(ui('已生成 AI 助手授权！复制下方配置交给你的 AI 助手即可'));
      }
    } catch (e: any) {
      onNotify(ui(e.message ?? '生成授权失败'), true);
    } finally {
      setSaving(false);
    }
  }

  const activePlatformMeta = (snapshot?.platforms ?? []).find((p: Any) => p.id === selectedPlatformId);
  const addingEnginePlatforms: Any[] = addingEngine
    ? addingEngine.platformIds
        .map(id => (snapshot?.platforms ?? []).find((p: Any) => p.id === id))
        .filter(Boolean)
    : [];
  const addingConfiguredSet = addingEngine ? configuredRecommendationKeys(addingEngine, snapshot) : new Set<string>();
  const resolvedPreviewBaseUrl = addingEngine?.isLocal
    ? sdUrl.trim()
    : String(activePlatformMeta?.baseUrl ?? '')
        .replace('{WorkspaceId}', workspaceVar.trim())
        .replace('{region}', regionVar.trim())
        .replace('{ProjectId}', projectVar.trim());
  const reusableConnPreview =
    addingEngine && activePlatformMeta
      ? findReusableConnection(
          snapshot,
          {
            ...activePlatformMeta,
            region: regionVar.trim() || activePlatformMeta.region
          },
          resolvedPreviewBaseUrl
        )
      : null;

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
              {modalNotice && !addingEngine && (
                <div
                  className={'v2-inline-alert' + (modalNotice.error ? ' is-error' : ' is-ok')}
                  role={modalNotice.error ? 'alert' : 'status'}
                >
                  <span>{modalNotice.text}</span>
                </div>
              )}

              {addingEngine ? (
                <div className="v2-engine-card is-ready" style={{ gap: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{ui('添加 {engine} 模型', { engine: ui(addingEngine.name) })}</strong>
                    <button
                      type="button"
                      className="v2-ghost"
                      onClick={() => {
                        setAddingEngine(null);
                        setFormError(null);
                      }}
                    >
                      {ui('返回厂商列表')}
                    </button>
                  </div>

                  {formError && (
                    <div className="v2-inline-alert is-error" role="alert">
                      <span>{formError}</span>
                    </div>
                  )}

                  {addingEngine.recommendedModels.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <span className="v2-muted" style={{ fontSize: 12 }}>{ui('快速点选推荐模型：')}</span>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {addingEngine.recommendedModels.map(m => {
                          const alreadyAdded =
                            m.requiresEndpointId && m.canonicalModel
                              ? addingConfiguredSet.has(`${m.platformId}|canonical:${m.canonicalModel}|${m.mediaKind}`)
                              : addingConfiguredSet.has(`${m.platformId}|${m.wireId}|${m.mediaKind}`);
                          const selected = m.requiresEndpointId
                            ? selectedPlatformId === m.platformId && mediaKind === m.mediaKind
                            : wireId === m.wireId &&
                              selectedPlatformId === m.platformId &&
                              mediaKind === m.mediaKind;
                          return (
                            <button
                              type="button"
                              key={`${m.platformId}:${m.wireId || m.canonicalModel || m.label}:${m.mediaKind}`}
                              className={selected ? 'v2-primary' : ''}
                              style={{ fontSize: 12 }}
                              title={m.wireId || m.canonicalModel || m.label}
                              onClick={() => {
                                if (selectedPlatformId !== m.platformId) {
                                  setRegionVar('');
                                  setWorkspaceVar('');
                                  setProjectVar('');
                                }
                                setSelectedPlatformId(m.platformId);
                                if (m.requiresEndpointId) {
                                  if (selectedPlatformId !== m.platformId) setWireId('');
                                } else {
                                  setWireId(m.wireId);
                                }
                                setMediaKind(m.mediaKind);
                                setFormError(null);
                              }}
                            >
                              <span>{ui(m.label)}</span>
                              {alreadyAdded && (
                                <span style={{ opacity: 0.75, fontSize: 11 }}>({ui('已添加')})</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {addingEnginePlatforms.length > 1 && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      <span className="v2-muted">{ui('连接协议 / 能力')}</span>
                      <select
                        value={selectedPlatformId}
                        onChange={e => {
                          const nextId = e.target.value;
                          setSelectedPlatformId(nextId);
                          setRegionVar('');
                          setWorkspaceVar('');
                          setProjectVar('');
                          setFormError(null);
                          const nextMeta = addingEnginePlatforms.find(p => p.id === nextId);
                          const nextMedia = nextMeta?.mediaKinds?.length
                            ? (nextMeta.mediaKinds[0] as 'VIDEO' | 'IMAGE')
                            : mediaKind;
                          if (nextMeta?.mediaKinds?.length) {
                            setMediaKind(nextMedia);
                          }
                          const matchedRec = addingEngine?.recommendedModels.find(
                            m => m.platformId === nextId && m.mediaKind === nextMedia
                          ) ?? addingEngine?.recommendedModels.find(m => m.platformId === nextId);
                          setWireId(matchedRec && !matchedRec.requiresEndpointId ? matchedRec.wireId : '');
                        }}
                      >
                        {addingEnginePlatforms.map(p => (
                          <option key={p.id} value={p.id}>
                            {ui(p.label)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {activePlatformMeta?.mediaKinds?.length > 1 && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      <span className="v2-muted">{ui('用于创作')}</span>
                      <select
                        value={mediaKind}
                        onChange={e => {
                          const nextMedia = e.target.value as 'VIDEO' | 'IMAGE';
                          setMediaKind(nextMedia);
                          setFormError(null);
                          const matchedRec = addingEngine?.recommendedModels.find(
                            m => m.platformId === selectedPlatformId && m.mediaKind === nextMedia
                          );
                          if (matchedRec) {
                            setWireId(matchedRec.requiresEndpointId ? '' : matchedRec.wireId);
                          }
                        }}
                      >
                        {activePlatformMeta.mediaKinds.map((mk: string) => (
                          <option key={mk} value={mk}>
                            {mk === 'IMAGE' ? ui('图片') : ui('视频')}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {addingEngine.isLocal && (
                    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                      <label style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                        <span className="v2-muted">{ui('本机 WebUI 地址')}</span>
                        <input
                          value={sdUrl}
                          onChange={e => {
                            setSdUrl(e.target.value);
                            setFormError(null);
                          }}
                        />
                      </label>
                      <button type="button" disabled={saving} onClick={() => void discoverSd()}>
                        {ui('读取本机模型')}
                      </button>
                    </div>
                  )}

                  {sdModels.length > 0 && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      <span className="v2-muted">{ui('选择已安装的本机模型')}</span>
                      <select
                        value={wireId}
                        onChange={e => {
                          setWireId(e.target.value);
                          setFormError(null);
                        }}
                      >
                        {sdModels.map(t => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                    <span className="v2-muted">
                      {selectedPlatformId.startsWith('BP.')
                        ? ui('BytePlus 推理接入点 ID（Endpoint ID）')
                        : ui('模型标识（Wire Model ID）')}
                    </span>
                    <input
                      value={wireId}
                      placeholder={
                        selectedPlatformId.startsWith('BP.')
                          ? ui('例如：ep-2026xxxx-xxxx（来自 BytePlus ModelArk 控制台）')
                          : ui('例如：gemini-omni-1.2-flash 或平台提供的模型 ID')
                      }
                      onChange={e => {
                        setWireId(e.target.value);
                        setFormError(null);
                      }}
                    />
                  </label>

                  {activePlatformMeta?.required?.includes('region') && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      <span className="v2-muted">{ui('服务地区')}</span>
                      <select
                        value={regionVar}
                        onChange={e => {
                          setRegionVar(e.target.value);
                          setFormError(null);
                        }}
                      >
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
                      <input
                        value={workspaceVar}
                        onChange={e => {
                          setWorkspaceVar(e.target.value);
                          setFormError(null);
                        }}
                      />
                    </label>
                  )}

                  {activePlatformMeta?.required?.includes('project') && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                      <span className="v2-muted">{ui('项目 ID')}</span>
                      <input
                        value={projectVar}
                        onChange={e => {
                          setProjectVar(e.target.value);
                          setFormError(null);
                        }}
                      />
                    </label>
                  )}

                  <p className="v2-muted" style={{ fontSize: 11.5, margin: 0 }}>
                    {addingEngine.isLocal
                      ? ui('将建立本机连接「{name}」，无需密钥。', { name: sdUrl.trim() || '127.0.0.1:7860' })
                      : reusableConnPreview
                        ? ui('将复用已有连接「{name}」（沿用现有密钥）。', {
                            name: ui(reusableConnPreview.displayName || activePlatformMeta?.label || selectedPlatformId)
                          })
                        : ui('将按「{protocol}」模板自动建立独立连接；保存后请为该连接填入密钥。', {
                            protocol: ui(activePlatformMeta?.label || selectedPlatformId)
                          })}
                  </p>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingEngine(null);
                        setFormError(null);
                      }}
                    >
                      {ui('取消')}
                    </button>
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
                      const summary = summarizeEngineConnections(eng, snapshot, credStates);
                      const conns = summary.connections;
                      const isReady = summary.statusKind === 'ready';
                      const isPartial = summary.statusKind === 'partial';
                      const isMissing = summary.statusKind === 'missing';
                      const engineModels = routings
                        .filter(r => !r.archivedAt && conns.some(c => c.connectionId === r.connectionId))
                        .map(r => models.find(m => m.modelId === r.modelId && !m.archivedAt)?.displayName)
                        .filter(Boolean);

                      return (
                        <div
                          key={eng.id}
                          data-v2-engine={eng.id}
                          className={'v2-engine-card' + (isReady ? ' is-ready' : '')}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                              <strong style={{ fontSize: 14 }}>{ui(eng.name)}</strong>
                              <span
                                className={
                                  'v2-badge ' +
                                  (isReady ? 'is-ok' : isPartial || isMissing ? 'is-warn' : '')
                                }
                              >
                                {isReady
                                  ? ui('已就绪')
                                  : isPartial
                                    ? ui('部分待填 ({ready}/{total})', {
                                        ready: summary.readyCount,
                                        total: summary.totalCount
                                      })
                                    : isMissing
                                      ? ui('需填密钥')
                                      : ui('未配置')}
                              </span>
                            </div>
                            <p className="v2-muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                              {ui(eng.desc)}
                            </p>
                            {isPartial && (
                              <div style={{ fontSize: 11.5, color: 'var(--v2-warn)' }}>
                                {ui('待填密钥：{names}', {
                                  names: summary.missingConnections.map(item => ui(item.label)).join(', ')
                                })}
                              </div>
                            )}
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
                            {!eng.isLocal && summary.totalCount > 1 && (
                              <div className="v2-conn-list">
                                {summary.items.map(item => (
                                  <div key={item.connectionId} className="v2-conn-row">
                                    <span className="v2-conn-name" title={ui(item.label)}>
                                      <span className={'v2-conn-dot ' + (item.ready ? 'is-ok' : 'is-warn')} />
                                      <span>{ui(item.label)}</span>
                                    </span>
                                    <button
                                      type="button"
                                      className={!item.ready ? 'v2-primary' : ''}
                                      style={{ fontSize: 11, minHeight: 22, padding: '2px 8px', flexShrink: 0 }}
                                      onClick={() => void openCredentialWindow(item.connectionId)}
                                    >
                                      {item.ready ? ui('管理密钥') : ui('填入密钥')}
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div style={{ display: 'flex', gap: 6 }}>
                            {!eng.isLocal && summary.totalCount === 1 && (
                              <button
                                type="button"
                                style={{ flex: 1, fontSize: 12 }}
                                className={!isReady ? 'v2-primary' : ''}
                                onClick={() => void openCredentialWindow(summary.items[0].connectionId)}
                              >
                                <KeyRound size={13} />
                                <span>{isReady ? ui('管理密钥') : ui('填入密钥')}</span>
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

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 4, gap: 8, flexWrap: 'wrap' }}>
                    <span className="v2-muted" style={{ fontSize: 12 }}>
                      {ui('所有 API 密钥只加密保存在你的本机系统保险库中，绝不上传第三方。')}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button
                        type="button"
                        className="v2-ghost"
                        style={{ fontSize: 12 }}
                        onClick={() => void loadData()}
                      >
                        <RefreshCw size={12} />
                        <span>{ui('刷新状态')}</span>
                      </button>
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
                      onClick={async () => {
                        const ok = await copyText(JSON.stringify(mcpConfigJson, null, 2));
                        if (ok) {
                          setCopied(true);
                          onNotify(ui('已复制配置到剪贴板'));
                          setTimeout(() => setCopied(false), 2000);
                        } else {
                          onNotify(ui('复制失败，请手动选中文本框内容按 Ctrl+C 复制'), true);
                        }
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
                                window.dispatchEvent(new Event('api-ui-config-changed'));
                                onNotify(ui('已撤销「{name}」的访问权限', { name: c.name }));
                              } catch (e: any) {
                                onNotify(ui(e?.message ?? '撤销授权失败'), true);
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
                    onClick={async () => {
                      const prompt = ui(
                        '请先调用 AICG MCP 的 canvas_dropoff_info 获取本会话交接盒目录，按 skills/aicg-blender-previz/SKILL.md 规范使用本机 Blender 渲染 5 秒 24fps clay 720p（1280x720）白模运镜 MP4 及第 0 帧 PNG，调用 canvas_dropoff_stage 通过 Seedance 2.5 合规预检后，用 canvas_context_execute (import_uploads) 导入当前画布。'
                      );
                      const ok = await copyText(prompt);
                      if (ok) {
                        setPrevizCopied(true);
                        onNotify(ui('已复制预演指令'));
                        setTimeout(() => setPrevizCopied(false), 2000);
                      } else {
                        onNotify(ui('复制失败，请手动选中文本框内容按 Ctrl+C 复制'), true);
                      }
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
