import React, { useEffect, useRef, useState } from 'react';
import { Plus, ArrowRight, Sun, Moon, Settings, Sparkles, Cpu, FolderOpen } from 'lucide-react';
import { ui, useUiLocale } from '../../shared/ui-locale.mjs';
import { api, type Any } from '../api';

type HomeViewProps = {
  workspace: Any;
  busy: boolean;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenProject: (id: string) => void;
  onCreateProject: (name: string) => Promise<any>;
  onOpenSettings: (tab?: 'engines' | 'agent' | 'general') => void;
};

export function HomeView({
  workspace,
  busy,
  theme,
  onToggleTheme,
  onOpenProject,
  onCreateProject,
  onOpenSettings
}: HomeViewProps) {
  useUiLocale(React);
  const projects: Any[] = Array.isArray(workspace?.projects) ? workspace.projects : [];
  const tasks: Any[] = Array.isArray(workspace?.tasks) ? workspace.tasks : [];
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [engineCount, setEngineCount] = useState<number | null>(null);
  const [agentCount, setAgentCount] = useState<number | null>(null);
  const [highlightCreate, setHighlightCreate] = useState(false);
  const createLock = useRef(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimer.current) clearTimeout(highlightTimer.current);
    };
  }, []);

  function focusCreateInput() {
    setHighlightCreate(true);
    nameInputRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    nameInputRef.current?.focus();
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => {
      setHighlightCreate(false);
      highlightTimer.current = null;
    }, 1400);
  }

  useEffect(() => {
    let live = true;
    const loadSummary = async () => {
      try {
        const [cfg, mcp] = await Promise.all([api.apiUiRead?.(), api.mcpClientSettings?.()]);
        if (!live) return;
        if (cfg?.ok) setEngineCount(cfg.value?.config?.routings?.length ?? 0);
        if (mcp?.ok) {
          const active = (mcp.value?.clients ?? []).filter((c: Any) => !c.revoked && !c.expired);
          setAgentCount(active.length);
        }
      } catch {}
    };
    void loadSummary();
    window.addEventListener('api-ui-config-changed', loadSummary);
    return () => {
      live = false;
      window.removeEventListener('api-ui-config-changed', loadSummary);
    };
  }, []);

  async function submitCreate(e: React.FormEvent) {
    e.preventDefault();
    if (busy || createLock.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('请先填写项目名称');
      focusCreateInput();
      return;
    }
    createLock.current = true;
    setCreating(true);
    setError('');
    try {
      const res = await onCreateProject(trimmed);
      if (!res || res.ok === false) {
        setError('项目未能建立，请重试');
        return;
      }
      setName('');
    } catch {
      setError('项目未能建立，请保留名称并重试');
    } finally {
      createLock.current = false;
      setCreating(false);
    }
  }

  const nativeControls = Boolean(api?.windowChrome?.nativeControls);

  return (
    <div className="v2-shell workbench-home">
      <header className={'v2-topbar' + (nativeControls ? ' has-native-controls' : '')}>
        <div className="v2-topbar-left">
          <div className="v2-brand-static">
            <span className="v2-brand-mark" aria-hidden="true">A</span>
            <span className="v2-brand-title">{ui('AICG 工作台')}</span>
          </div>
          <span className="v2-topbar-sep" aria-hidden="true">·</span>
          <small className="v2-muted" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>
            {ui('AI 助手协作 · 画布分镜 · 一键成片')}
          </small>
        </div>
        <div className="v2-topbar-right">
          <button
            type="button"
            className="v2-theme-toggle"
            onClick={onToggleTheme}
            title={theme === 'dark' ? ui('切换至 Lovart 浅色画室') : ui('切换至 LibTV 暗色磨砂')}
          >
            {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
            <span>{theme === 'dark' ? ui('浅色画室') : ui('暗色磨砂')}</span>
          </button>
          <button
            type="button"
            className="v2-top-btn"
            data-v2-action="open-settings"
            onClick={() => onOpenSettings('engines')}
          >
            <Settings size={13} />
            <span>{ui('设置中心')}</span>
          </button>
        </div>
      </header>

      <main className="v2-home">
        <div className="v2-home-inner">
          <section className="v2-home-hero">
            <div>
              <h1>{ui('你的创作空间')}</h1>
              <p>{ui('打开一个项目，让 AI 助手帮你建分镜、连素材、写提示词；你只需轻松点选和确认。')}</p>
            </div>

            <form
              className={'v2-home-create' + (highlightCreate || error ? ' is-highlighted' : '')}
              onSubmit={submitCreate}
            >
              <input
                ref={nameInputRef}
                name="projectName"
                value={name}
                maxLength={160}
                disabled={busy || creating}
                autoComplete="off"
                placeholder={ui('输入新项目名称，如：夕阳车站短片…')}
                onChange={e => {
                  setName(e.target.value);
                  if (error) setError('');
                }}
              />
              <button
                type="submit"
                className="v2-primary"
                disabled={busy || creating}
              >
                <Plus size={15} />
                <span>{creating ? ui('建立中…') : ui('新建项目')}</span>
              </button>
            </form>
          </section>

          {error && (
            <div role="alert" style={{ color: 'var(--v2-danger)', fontSize: 12.5 }}>
              {ui(error)}
            </div>
          )}

          {/* 30-Second Creator Readiness Strip */}
          <section className="v2-home-ready-strip" aria-label={ui('创作准备状态')}>
            <div className="v2-ready-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Cpu size={18} style={{ color: 'var(--v2-accent)' }} />
                <div>
                  <strong>{ui('创作引擎（生图 / 生视频）')}</strong>
                  <small>
                    {engineCount === null
                      ? ui('正在读取…')
                      : engineCount > 0
                        ? ui('已配置 {count} 个可用模型', { count: engineCount })
                        : ui('点右侧 30 秒填入模型密钥即可开用')}
                  </small>
                </div>
              </div>
              <button type="button" onClick={() => onOpenSettings('engines')}>
                {engineCount ? ui('管理模型') : ui('去配置')}
              </button>
            </div>

            <div className="v2-ready-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Sparkles size={18} style={{ color: 'var(--v2-accent)' }} />
                <div>
                  <strong>{ui('AI 助手接入')}</strong>
                  <small>
                    {agentCount === null
                      ? ui('正在读取…')
                      : agentCount > 0
                        ? ui('已授权 {count} 个本机 AI 助手', { count: agentCount })
                        : ui('授权你的 AI 助手自动操作画布')}
                  </small>
                </div>
              </div>
              <button type="button" onClick={() => onOpenSettings('agent')}>
                {agentCount ? ui('查看授权') : ui('连接助手')}
              </button>
            </div>
          </section>

          {/* Project Cards */}
          <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 style={{ fontSize: 15, fontWeight: 650 }}>{ui('我的项目')}</h2>
              <span className="v2-muted" style={{ fontSize: 12 }}>
                {ui('共 {count} 个项目', { count: projects.length })}
              </span>
            </div>

            {projects.length > 0 ? (
              <div className="v2-project-grid">
                {projects.map((p, idx) => {
                  const title = typeof p.name === 'string' && p.name.trim() ? p.name : ui('未命名項目');
                  const count = tasks.filter(t => t.projectId === p.id).length;
                  return (
                    <button
                      type="button"
                      key={p.id}
                      className="v2-project-card"
                      disabled={busy || creating}
                      onClick={() => onOpenProject(p.id)}
                    >
                      <div className={`v2-project-cover v2-cover-${idx % 4}`}>
                        <span>{ui('{count} 个创作任务', { count })}</span>
                        <span>{ui('进入画布')}</span>
                      </div>
                      <div className="v2-project-body">
                        <div style={{ minWidth: 0 }}>
                          <strong>{title}</strong>
                          <small>{p.description || ui('素材、分镜与成片，在同一画布接续创作')}</small>
                        </div>
                        <ArrowRight size={16} className="v2-muted" />
                      </div>
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="v2-project-card v2-project-card-create"
                  disabled={busy || creating}
                  onClick={focusCreateInput}
                >
                  <span className="v2-project-create-icon" aria-hidden="true">
                    <Plus size={20} />
                  </span>
                  <strong>{ui('新建项目')}</strong>
                  <small>{ui('输入名称，开启新的空白画布')}</small>
                </button>
              </div>
            ) : (
              <div className="v2-ready-card" style={{ padding: 28, justifyContent: 'center', textAlign: 'center' }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                  <FolderOpen size={28} className="v2-muted" />
                  <strong>{ui('还没有项目')}</strong>
                  <small>{ui('在右上角输入项目名称，点「新建项目」就能进入空白画布开始创作。')}</small>
                  <button
                    type="button"
                    className="v2-primary"
                    disabled={busy || creating}
                    onClick={focusCreateInput}
                  >
                    <Plus size={15} />
                    <span>{ui('新建项目')}</span>
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
