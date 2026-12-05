import React, { useEffect, useRef, useState } from 'react';
import { Sun, Moon, Save, Settings, LogOut, Sparkles, Activity } from 'lucide-react';
import { ui, useUiLocale } from '../../shared/ui-locale.mjs';
import { connectionState } from '../../shared/connection-state.mjs';
import { api, type Any } from '../api';
import {
  diffAgentOperations,
  latestAgentActivity,
  shortSummary,
  AGENT_ACTIVITY_MS,
  type AgentActivity
} from '../agent-activity';

type TopBarProps = {
  graph: Any;
  workspace: Any;
  dirty: boolean;
  busy: boolean;
  theme: 'dark' | 'light';
  onHome: () => void;
  onSwitchProject: (id: string) => void;
  onSave: () => void;
  onToggleTheme: () => void;
  onOpenSettings: (tab?: 'engines' | 'agent' | 'general') => void;
  onOpenAgent: () => void;
  onExit: () => void;
};

export function TopBar({
  graph,
  workspace,
  dirty,
  busy,
  theme,
  onHome,
  onSwitchProject,
  onSave,
  onToggleTheme,
  onOpenSettings,
  onOpenAgent,
  onExit
}: TopBarProps) {
  useUiLocale(React);
  const [agentStatus, setAgentStatus] = useState<Any | null>(null);
  const [pendingSave, setPendingSave] = useState(false);
  const [activity, setActivity] = useState<AgentActivity | null>(null);
  const revRef = useRef(0);
  const seenOpsRef = useRef<Set<string> | null>(null);
  const scopeKey = `${graph.projectId}|${graph.graphId}`;

  useEffect(() => {
    let live = true;
    seenOpsRef.current = null;
    setActivity(null);
    const refresh = async () => {
      const ticket = ++revRef.current;
      try {
        const [st, pers] = await Promise.all([
          api.agentStatus?.(),
          api.libraryPersistenceStatus?.()
        ]);
        if (!live || ticket !== revRef.current) return;
        if (st?.ok) {
          setAgentStatus(st.value);
          const target = st.value?.target;
          if (!target || `${target.projectId}|${target.graphId}` === scopeKey) {
            const diff = diffAgentOperations(seenOpsRef.current, st.value?.recentOperations);
            seenOpsRef.current = diff.seen;
            const next = latestAgentActivity(diff.fresh);
            if (next) setActivity(next);
          }
        }
        if (pers?.ok) setPendingSave(Boolean(pers.value?.pending && !pers.value.pending.stale));
      } catch {}
    };
    void refresh();
    const stop = api.onAgentChange?.(() => void refresh());
    const timer = setInterval(() => void refresh(), 2500);
    return () => {
      live = false;
      clearInterval(timer);
      stop?.();
    };
  }, [scopeKey]);

  useEffect(() => {
    if (!activity) return;
    const timer = setTimeout(() => setActivity(null), AGENT_ACTIVITY_MS);
    return () => clearTimeout(timer);
  }, [activity?.key]);

  const activityLabel = !activity
    ? ''
    : activity.rejected
      ? ui('AI 助手 · 操作未通过')
      : activity.kind === 'undo'
        ? ui('AI 助手 · 撤销修改')
        : activity.kind === 'merge'
          ? ui('AI 助手 · 拼接成片')
          : ui('AI 助手 · 修改画布');

  const scopedStatus =
    agentStatus?.target && `${agentStatus.target.projectId}|${agentStatus.target.graphId}` !== scopeKey
      ? null
      : agentStatus;
  const view = connectionState(scopedStatus);
  const pendingProposals = (scopedStatus?.proposals ?? []).filter((p: Any) => p.status === 'pending').length;
  const pendingCount = pendingProposals + (pendingSave ? 1 : 0);
  const connected = view.kind === 'connected' || view.kind === 'connecting';

  const agentText =
    pendingCount > 0
      ? ui('AI 助手 · {count} 项待确认', { count: pendingCount })
      : view.kind === 'connected'
        ? ui('AI 助手已就绪')
        : view.kind === 'connecting'
          ? ui('等待 AI 助手连入')
          : ui('AI 助手协作');

  const nativeControls = Boolean(api?.windowChrome?.nativeControls);

  return (
    <header className={'v2-topbar' + (nativeControls ? ' has-native-controls' : '')}>
      <div className="v2-topbar-left">
        <button
          type="button"
          className="v2-brand-btn"
          aria-label={ui('返回工作台首頁')}
          title={ui('返回项目首页')}
          onClick={onHome}
        >
          <span className="v2-brand-mark" aria-hidden="true">A</span>
          <span className="v2-brand-title">{ui('AICG 工作台')}</span>
        </button>
        <span className="v2-topbar-sep" aria-hidden="true">/</span>
        <select
          className="v2-project-select"
          aria-label={ui('目前項目')}
          value={graph.projectId}
          disabled={busy}
          onChange={e => onSwitchProject(e.target.value)}
        >
          {(workspace?.projects ?? []).map((p: Any) => (
            <option key={p.id} value={p.id}>
              {p.name || ui('未命名項目')}
            </option>
          ))}
        </select>
      </div>

      <div className="v2-topbar-right">
        {activity && (
          <span
            key={activity.key}
            className={'v2-agent-activity' + (activity.rejected ? ' is-rejected' : '')}
            role="status"
            aria-live="polite"
            title={activity.summary || undefined}
          >
            <Activity size={12} />
            <strong>{activityLabel}</strong>
            {activity.summary ? (
              <span className="v2-agent-activity-summary">{shortSummary(activity.summary)}</span>
            ) : null}
            {activity.count > 1 ? <em>{ui('{count} 步', { count: activity.count })}</em> : null}
          </span>
        )}
        <button
          type="button"
          className={
            'v2-agent-pill' +
            (pendingCount > 0 ? ' has-pending' : connected ? ' is-connected' : '') +
            (activity && !activity.rejected ? ' is-active' : '')
          }
          onClick={onOpenAgent}
          title={ui('打开 AI 助手协作与审批中心')}
        >
          <span className="v2-status-dot" />
          <Sparkles size={12} />
          <span>{agentText}</span>
        </button>

        <button
          type="button"
          className="v2-theme-toggle"
          onClick={onToggleTheme}
          title={theme === 'dark' ? ui('切换至 Lovart 浅色画室') : ui('切换至 LibTV 暗色磨砂')}
          aria-label={ui('切换深浅外观')}
        >
          {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
          <span>{theme === 'dark' ? ui('浅色') : ui('暗色')}</span>
        </button>

        <button
          type="button"
          className={'v2-top-btn' + (dirty ? ' v2-primary' : '')}
          disabled={busy || !dirty}
          onClick={onSave}
          title={dirty ? ui('有未保存修改，点击手动保存项目') : ui('项目已保存')}
        >
          {dirty && <span className="v2-dirty-dot" />}
          <Save size={13} />
          <span>{dirty ? ui('保存') : ui('已保存')}</span>
        </button>

        <button
          type="button"
          className="v2-top-btn"
          data-v2-action="open-settings"
          onClick={() => onOpenSettings('engines')}
          title={ui('模型密钥、AI 助手接入与备份设置')}
        >
          <Settings size={13} />
          <span>{ui('设置')}</span>
        </button>

        {!nativeControls && (
          <button
            type="button"
            className="v2-top-btn v2-ghost"
            aria-label={ui('退出画布')}
            title={ui('退出工作台')}
            onClick={onExit}
          >
            <LogOut size={14} />
          </button>
        )}
      </div>
    </header>
  );
}
