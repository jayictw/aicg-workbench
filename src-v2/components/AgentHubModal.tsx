import React, { useEffect, useRef, useState } from 'react';
import { X, Sparkles, Check, Power, ShieldCheck, Box, Copy, RefreshCw } from 'lucide-react';
import { ui, useUiLocale } from '../../shared/ui-locale.mjs';
import { describeCanvasChange } from '../../shared/agent-description.mjs';
import { connectionState } from '../../shared/connection-state.mjs';
import { api, roleLabel, copyText, type Any } from '../api';

type AgentHubModalProps = {
  open: boolean;
  graph: Any;
  hasDraft: boolean;
  onClose: () => void;
  onState: (state: Any) => void;
  onOpenAgentSetup: () => void;
};

export function AgentHubModal({
  open,
  graph,
  hasDraft,
  onClose,
  onState,
  onOpenAgentSetup
}: AgentHubModalProps) {
  useUiLocale(React);
  const [status, setStatus] = useState<Any | null>(null);
  const [persistence, setPersistence] = useState<Any | null>(null);
  const [mcpClients, setMcpClients] = useState<Any[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [blenderInfo, setBlenderInfo] = useState<Any | null>(null);
  const [blenderChecking, setBlenderChecking] = useState(false);
  const [previzCopied, setPrevizCopied] = useState(false);
  const epochRef = useRef(0);
  const scopeKey = `${graph.projectId}|${graph.graphId}`;

  const checkBlender = async () => {
    if (!api.blenderStatus) return;
    setBlenderChecking(true);
    try {
      const r = await api.blenderStatus();
      if (r?.ok) setBlenderInfo(r.value);
    } catch {} finally {
      setBlenderChecking(false);
    }
  };

  const refresh = async () => {
    const ticket = ++epochRef.current;
    try {
      const [r, pers, mcp] = await Promise.all([
        api.agentStatus(),
        api.libraryPersistenceStatus(),
        api.mcpClientSettings ? api.mcpClientSettings().catch(() => null) : Promise.resolve(null)
      ]);
      if (ticket !== epochRef.current) return;
      if (r?.ok) setStatus(r.value);
      if (pers?.ok) setPersistence(pers.value);
      if (mcp?.ok && Array.isArray(mcp.value?.clients)) setMcpClients(mcp.value.clients);
    } catch {}
  };

  useEffect(() => {
    if (!open) return;
    setNotice('');
    void refresh();
    void checkBlender();
    const timer = setInterval(() => void refresh(), 800);
    return () => {
      epochRef.current++;
      clearInterval(timer);
    };
  }, [open, scopeKey]);

  if (!open) return null;

  const view = connectionState(status);
  const hasActiveAuthorizedClient =
    mcpClients !== null ? mcpClients.some((c: Any) => !c.revoked && !c.expired) : null;
  const isAssistantUnconfigured =
    status?.connection?.configured === false ||
    (hasActiveAuthorizedClient === false && view.kind !== 'connected' && view.kind !== 'connecting');
  const proposals: Any[] = status?.proposals ?? [];
  const pendingProposals = proposals.filter(p => p.status === 'pending');

  async function runAction(fn: () => Promise<any>, okText?: string) {
    setBusy(true);
    setNotice('');
    try {
      const r = await fn();
      if (!r.ok) throw Error(r.error?.message ?? ui('操作未完成'));
      if (okText) setNotice(okText);
      await refresh();
      return r.value;
    } catch (e: any) {
      setNotice(ui(e.message ?? '操作未完成'));
      return null;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="v2-overlay" onClick={onClose}>
      <div className="v2-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={ui('AI 助手协作中心')}>
        <header className="v2-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sparkles size={18} style={{ color: 'var(--v2-accent)' }} />
            <div>
              <h2>{ui('AI 助手协作中心')}</h2>
              <p className="v2-muted" style={{ fontSize: 12 }}>
                {ui('助手帮你建分镜、连素材和写提示词；涉及扣费生成或保存项目时由你亲自确认。')}
              </p>
            </div>
          </div>
          <button type="button" className="v2-ghost" onClick={onClose} aria-label={ui('关闭')}>
            <X size={16} />
          </button>
        </header>

        <div className="v2-modal-body">
          {/* Connection Status Card */}
          <div
            className="v2-engine-card"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              flexWrap: 'wrap',
              justifyContent: 'space-between'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span
                className={
                  'v2-badge ' +
                  (view.kind === 'connected' ? 'is-ok' : view.kind === 'connecting' ? 'is-warn' : '')
                }
              >
                ●{' '}
                {view.kind === 'connected'
                  ? ui('AI 助手已连接')
                  : view.kind === 'connecting'
                    ? ui('等待助手接入')
                    : isAssistantUnconfigured
                      ? ui('尚未授权助手')
                      : ui('当前未开启协作')}
              </span>
              <span className="v2-muted" style={{ fontSize: 12 }}>
                {ui('当前画布：{name}', { name: graph.name })}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              {isAssistantUnconfigured ? (
                <button
                  type="button"
                  className="v2-primary"
                  onClick={() => {
                    onClose();
                    onOpenAgentSetup();
                  }}
                >
                  {ui('去授权我的 AI 助手')}
                </button>
              ) : view.active ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(() => api.agentClose(), ui('已暂停本次 AI 助手协作'))}
                >
                  <Power size={13} />
                  <span>{ui('暂停协作')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="v2-primary"
                  disabled={busy}
                  onClick={() => void runAction(() => api.agentOpen(), ui('已开启 AI 助手协作通道'))}
                >
                  <Sparkles size={13} />
                  <span>{ui('开启助手协作')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAgentSetup();
                }}
              >
                {ui('管理助手授权')}
              </button>
            </div>
          </div>

          {hasDraft && (
            <div className="v2-dock-warning" role="alert">
              {ui('你当前有未保存的本地微调草稿，请先应用或重置后再批准助手修改。')}
            </div>
          )}

          {/* Pending Library Save / Backup Approval (keeps trusted data-library-confirm attributes!) */}
          {persistence?.pending && (
            <section className="v2-engine-card is-ready" aria-label={ui('项目保存确认')}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <ShieldCheck size={16} style={{ color: 'var(--v2-accent)' }} />
                  {ui('AI 助手请求：{action}', {
                    action:
                      ({
                        save: ui('保存整个项目库'),
                        backup: ui('创建项目备份'),
                        'restore-copy': ui('恢复到新副本')
                      } as Any)[persistence.pending.action] ?? persistence.pending.action
                  })}
                </strong>
                <span className="v2-badge is-warn">{ui('需你确认')}</span>
              </div>
              <p className="v2-muted" style={{ fontSize: 12.5 }}>
                {ui('涉及 {count} 个项目（当前版本 r{rev}）。', {
                  count: persistence.pending.projectCount,
                  rev: persistence.pending.savedLibraryRevision
                })}{' '}
                {persistence.pending.stale
                  ? ui('该请求已过期，请让助手重新读取。')
                  : ui('只有你点击「批准」才会真正写入硬盘。')}
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  disabled={busy}
                  data-library-confirm="cancel"
                  data-library-preview-id={persistence.pending.previewId}
                  onClick={() =>
                    void runAction(
                      () =>
                        api.libraryPersistenceConfirm({
                          previewId: persistence.pending.previewId,
                          approved: false
                        }),
                      ui('已取消本次保存请求')
                    )
                  }
                >
                  {ui('暂不执行')}
                </button>
                <button
                  type="button"
                  className="v2-primary"
                  disabled={busy || hasDraft || persistence.pending.stale || persistence.pending.approved}
                  data-library-confirm="approve"
                  data-library-preview-id={persistence.pending.previewId}
                  onClick={() =>
                    void runAction(
                      () =>
                        api.libraryPersistenceConfirm({
                          previewId: persistence.pending.previewId,
                          approved: true
                        }),
                      ui('已批准本次操作')
                    )
                  }
                >
                  <Check size={14} />
                  <span>{ui('批准本次操作')}</span>
                </button>
              </div>
            </section>
          )}

          {/* Pending Canvas Proposals (keeps trusted data-c3-confirm-preview attributes!) */}
          {pendingProposals.length > 0 ? (
            pendingProposals.map((p: Any) => (
              <section key={p.proposalId} className="v2-engine-card is-ready">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>{p.summary || ui('AI 助手提议修改画布')}</strong>
                  <span className="v2-badge is-warn">{ui('待确认')}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {(p.diff ?? [])
                    .filter((d: Any) => d.kind === 'node' || d.key === 'nodes')
                    .map((d: Any, i: number) => (
                      <div
                        key={i}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr',
                          gap: 8,
                          fontSize: 12
                        }}
                      >
                        <div style={{ padding: 8, borderRadius: 8, background: 'var(--v2-surface-solid)' }}>
                          <div className="v2-muted" style={{ fontSize: 11, marginBottom: 4 }}>{ui('修改前')}</div>
                          <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>
                            {describeCanvasChange(d.before, graph, p.diff, 'before', ui)}
                          </pre>
                        </div>
                        <div style={{ padding: 8, borderRadius: 8, background: 'var(--v2-surface-solid)' }}>
                          <div className="v2-muted" style={{ fontSize: 11, marginBottom: 4 }}>{ui('修改后')}</div>
                          <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>
                            {describeCanvasChange(d.after, graph, p.diff, 'after', ui)}
                          </pre>
                        </div>
                      </div>
                    ))}
                  {(p.diff ?? [])
                    .filter((d: Any) => d.key === 'edges' || d.kind === 'edge' || d.before?.source || d.after?.source)
                    .map((d: Any, i: number) => {
                      const e = d.after ?? d.before;
                      const src = e && graph.nodes.find((n: Any) => n.id === e.source?.nodeId);
                      const dst = e && graph.nodes.find((n: Any) => n.id === e.target?.nodeId);
                      return (
                        <div key={'e-' + i} style={{ fontSize: 12 }} className="v2-muted">
                          {d.after ? ui('新增连线：') : ui('移除连线：')}
                          {src?.humanCode ?? ''} → {dst?.humanCode ?? ''} ({roleLabel(e?.role ?? '')})
                        </div>
                      );
                    })}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="v2-primary"
                    disabled={busy || hasDraft || p.status !== 'pending'}
                    data-c3-confirm-preview="true"
                    data-c3-proposal-id={p.proposalId}
                    data-c3-expected-revision={p.expectedRevision}
                    data-c3-preview-digest={p.previewDigest}
                    onClick={async () => {
                      const res = await runAction(
                        () =>
                          api.c3Apply({
                            proposalId: p.proposalId,
                            expectedRevision: p.expectedRevision,
                            previewDigest: p.previewDigest
                          }),
                        ui('已确认并应用到画布，记得手动保存项目')
                      );
                      if (res?.state) onState(res.state);
                    }}
                  >
                    <Check size={14} />
                    <span>{ui('同意并应用到画布')}</span>
                  </button>
                </div>
              </section>
            ))
          ) : !persistence?.pending ? (
            <div style={{ textAlign: 'center', padding: '18px 10px' }} className="v2-muted">
              {ui('当前没有待你审批的提案。你可以直接告诉 AI 助手想做什么，完成后所有修改都会实时出现在画布上。')}
            </div>
          ) : null}

          {/* Recent Undoable Operations */}
          {(status?.recentOperations ?? []).length > 0 && (
            <div className="v2-engine-card">
              <strong style={{ fontSize: 12.5 }}>{ui('助手最近执行的画布操作（随时可在画布点撤销）')}</strong>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                {(status?.recentOperations ?? []).slice(-6).reverse().map((op: Any) => (
                  <div
                    key={op.requestId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      paddingTop: 4,
                      borderTop: '1px solid var(--v2-border)'
                    }}
                  >
                    <span>{op.summary}</span>
                    <span className="v2-muted">{op.rejected ? ui('未执行') : ui('已完成')}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Optional 3D Motion Previz Extension (Blender) */}
          <div className="v2-engine-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <Box size={14} style={{ color: 'var(--v2-accent)' }} />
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
            <p className="v2-muted" style={{ fontSize: 12 }}>
              {ui('可选安装免费开源 Blender，让你的 AI 助手在本地渲染白模运镜 MP4 并通过受控交接盒直接导入画布；未安装不影响工作台任何核心功能。')}
            </p>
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
                style={{ fontSize: 12 }}
                onClick={async () => {
                  const prompt = ui(
                    '请先调用 AICG MCP 的 canvas_dropoff_info 获取本会话交接盒目录，按 skills/aicg-blender-previz/SKILL.md 规范使用本机 Blender 渲染 5 秒 24fps clay 720p（1280x720）白模运镜 MP4 及第 0 帧 PNG，调用 canvas_dropoff_stage 通过 Seedance 2.5 合规预检后，用 canvas_context_execute (import_uploads) 导入当前画布。'
                  );
                  const ok = await copyText(prompt);
                  if (ok) {
                    setPrevizCopied(true);
                    setNotice(ui('已复制预演指令'));
                    setTimeout(() => setPrevizCopied(false), 2000);
                  } else {
                    setNotice(ui('复制失败，请手动选中文本框内容按 Ctrl+C 复制'));
                  }
                }}
              >
                {previzCopied ? <Check size={12} /> : <Copy size={12} />}
                <span>{previzCopied ? ui('已复制预演指令') : ui('一键复制预演指令')}</span>
              </button>
            </div>
          </div>

          {notice && (
            <div role="status" style={{ fontSize: 12.5, color: 'var(--v2-accent)' }}>
              {notice}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
