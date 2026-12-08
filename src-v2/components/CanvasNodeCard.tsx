import React, { memo, useEffect, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Image as ImageIcon,
  Film,
  Music,
  FileText,
  Pencil,
  Layers,
  Maximize2,
  MoreHorizontal,
  Camera,
  Download,
  FolderOpen,
  Check,
  X,
  Loader2
} from 'lucide-react';
import { ui, useUiLocale } from '../../shared/ui-locale.mjs';
import { isCanvasDragTarget } from '../../shared/canvas-drag.mjs';
import { runStateLabel } from '../../shared/generation-label.mjs';
import { textRecord } from '../../shared/core.mjs';
import { evaluateV2VCompatibility } from '../../shared/v2v-compatibility.mjs';
import { CardVideo } from '../../src/CardVideo';
import { CompositionNode } from '../../src/CompositionNode';
import { ResultFileButton } from '../../src/ResultFileButton';
import { VideoProgress } from '../../src/VideoProgress';
import { modeLabel, roleLabel, type Any } from '../api';
import {
  resolveActiveGeneration,
  formatElapsed,
  generationPhaseToken
} from '../generation-progress';

function ElapsedTimer({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return <>{formatElapsed(startedAt, now)}</>;
}

const kindIcon = (kind: string, size = 14) =>
  kind.includes('video') ? (
    <Film size={size} />
  ) : kind.includes('audio') ? (
    <Music size={size} />
  ) : kind.includes('image') ? (
    <ImageIcon size={size} />
  ) : (
    <FileText size={size} />
  );

export function V2Media({
  type,
  url,
  name,
  cardPreview = false
}: {
  type: string;
  url: string;
  name: string;
  cardPreview?: boolean;
}) {
  useUiLocale(React);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);

  if (failed) {
    return (
      <div className="v2-node-empty" role="alert">
        <strong>{ui('媒体暂时无法读取')}</strong>
        <small>{ui('请检查原文件或重新定位')}</small>
      </div>
    );
  }
  if (type === 'image') {
    return <img src={url} alt={name} draggable={false} onError={() => setFailed(true)} />;
  }
  if (type === 'video' && cardPreview) {
    return <CardVideo src={url} name={name} onError={() => setFailed(true)} />;
  }
  if (type === 'video') {
    return (
      <video
        className="nodrag nowheel"
        src={url}
        controls
        controlsList="nodownload"
        preload="metadata"
        aria-label={name}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <audio
      className="nodrag nowheel"
      src={url}
      controls
      preload="metadata"
      aria-label={name}
      onError={() => setFailed(true)}
    />
  );
}

export const CanvasNodeCard = memo(function CanvasNodeCard({ data, selected }: NodeProps) {
  useUiLocale(React);
  const d = data as Any;
  const n = d.node;
  if (n.kind === 'compose.video') {
    return <CompositionNode data={d} selected={selected} />;
  }

  const g = d.graph;
  const isGen = n.kind.startsWith('generate.');
  const isVideo = n.kind.includes('video');
  const isText = ['text', 'prompt'].includes(n.kind);
  const r = g.results[n.payload.previewResultId];
  const mid = isGen ? r?.mediaVersionId : n.payload.mediaVersionId;
  const m = g.mediaVersions[mid];
  const run = g.runs[n.payload.latestRunId];
  const reviews = g.reviews[n.id] ?? [];
  const versions = Object.values(g.results).filter((x: any) => x.producerNodeId === n.id);
  const ports = n.ports.filter((p: Any) => p.key !== 'produces' && p.key !== 'producer');
  const inputs = ports.filter((p: Any) => p.direction === 'in');

  let textContent = '';
  if (isText) {
    try {
      textContent = textRecord(g, n, n.payload.currentTextVersionId).text;
    } catch {
      textContent = ui('文字版本缺失');
    }
  }

  const kindText = isGen
    ? isVideo
      ? ui('视频分镜')
      : ui('图片任务')
    : isText
      ? ui('文本')
      : n.kind.startsWith('output.')
        ? ui('输出')
        : ui('素材');

  // Compact summary string for generation cards
  const sel =
    n.payload.providerInputSelection ??
    n.payload.videoInputSelection ??
    n.payload.imageInputSelection;
  const params = { ...sel?.defaults, ...sel?.parameters };
  const summaryParts = [
    sel?.mode ? modeLabel(sel.mode) : null,
    params.aspect_ratio ?? params.ratio,
    params.duration ? `${params.duration}s` : null,
    params.resolution ?? params.image_size
  ].filter(Boolean);

  const v2v = !isGen && m?.type === 'video' ? evaluateV2VCompatibility(m).byteplusSeedance25 : null;
  const canExtractFirstFrame = m?.type === 'video' && !d.issue && typeof d.extractFirstFrame === 'function';
  const activeGen = isGen ? resolveActiveGeneration(run, d.pendingGeneration) : null;
  const phaseToken = activeGen ? generationPhaseToken(activeGen.phase, Boolean(m)) : null;
  const phaseLabel =
    phaseToken === 'downloading'
      ? ui('下载结果中')
      : phaseToken === 'polling'
        ? ui('云端渲染中')
        : phaseToken === 'regenerating'
          ? ui('生成新版本中')
          : phaseToken === 'generating'
            ? ui('生成中')
            : '';

  return (
    <article
      className={
        'v2-node ' +
        (selected ? 'is-selected ' : '') +
        (activeGen ? 'is-generating ' : '') +
        (isGen ? 'task-node' : 'source-node')
      }
      data-canvas-node-id={n.id}
      aria-label={`${n.humanCode}｜${n.label}`}
    >
      {/* Floating compact top toolbar on selection */}
      {selected && (
        <div className="v2-node-actions nodrag nowheel">
          {isGen ? (
            <>
              <button
                type="button"
                disabled={d.hasDraft}
                onClick={() => d.inspect('versions')}
                title={ui('查看历史版本与来源')}
              >
                <Layers size={12} />
                <span>{versions.length ? ui('{count} 版本', { count: versions.length }) : ui('详情')}</span>
              </button>
            </>
          ) : isText ? (
            <button type="button" onClick={() => d.editText(n.id)}>
              <Pencil size={12} />
              <span>{ui('编辑文字')}</span>
            </button>
          ) : (
            <button type="button" onClick={() => d.inspect('inputs')}>
              <Layers size={12} />
              <span>{ui('关联')}</span>
            </button>
          )}
          {canExtractFirstFrame && (
            <button
              type="button"
              disabled={d.hasDraft || d.busy}
              onClick={() => d.extractFirstFrame(n.id)}
              title={ui('提取视频第 0 帧为独立图片节点')}
            >
              <Camera size={12} />
              <span>{ui('提取首帧')}</span>
            </button>
          )}
          {m && (
            <button
              type="button"
              title={ui('放大预览')}
              aria-label={ui('{code} 放大预览', { code: n.humanCode })}
              onClick={() => d.view(n.id, r?.id ?? null, mid)}
            >
              <Maximize2 size={12} />
            </button>
          )}
          {isGen && r && m && !d.issue && (
            <>
              <ResultFileButton
                g={g}
                nodeId={n.id}
                resultId={r.id}
                mediaVersionId={mid}
                action="save-as"
                icon={<Download size={12} />}
                iconOnly
                title={isVideo ? ui('另存视频') : ui('另存图片')}
                ariaLabel={ui('{code} 另存文件', { code: n.humanCode })}
                onSuccess={v => d.notify?.(ui('已保存：{name}', { name: v.fileName }))}
                onError={msg => d.notify?.(msg, true)}
              />
              <ResultFileButton
                g={g}
                nodeId={n.id}
                resultId={r.id}
                mediaVersionId={mid}
                action="reveal"
                icon={<FolderOpen size={12} />}
                iconOnly
                title={ui('打开文件位置')}
                ariaLabel={ui('{code} 打开文件位置', { code: n.humanCode })}
                onError={msg => d.notify?.(msg, true)}
              />
            </>
          )}
          <button
            type="button"
            aria-label={ui('{code} 更多操作', { code: n.humanCode })}
            onClick={d.openQuickMenu}
          >
            <MoreHorizontal size={13} />
          </button>
        </div>
      )}

      {/* Card Header */}
      <header className="v2-node-head" data-canvas-drag-surface>
        <span className="v2-node-code">
          {kindIcon(n.kind, 13)}
          <span>{n.humanCode}</span>
        </span>
        <span className="v2-node-kind">{kindText}</span>
      </header>

      {/* Media / Text Body */}
      {isText ? (
        <div className="v2-node-text" data-canvas-drag-surface>
          {textContent || ui('双击输入提示词或脚本文本…')}
        </div>
      ) : m ? (
        <div
          className={'v2-node-media' + (activeGen ? ' has-gen-overlay' : '')}
          data-canvas-drag-surface={m.type === 'image' ? true : undefined}
          onPointerDownCapture={e => {
            if (
              m.type === 'audio' &&
              e.pointerType === 'mouse' &&
              e.button === 0 &&
              e.isPrimary &&
              isCanvasDragTarget(e.target)
            ) {
              e.currentTarget.setPointerCapture(e.pointerId);
            }
          }}
        >
          {d.issue ? (
            <div className="v2-node-empty">
              <strong>{ui('媒体文件缺失')}</strong>
              <small>{ui('请重新定位原文件')}</small>
            </div>
          ) : (
            <V2Media
              cardPreview
              type={m.type}
              url={'canvas://media/' + mid}
              name={`${n.humanCode} ${n.label}`}
            />
          )}
          {activeGen && (
            <div className="v2-node-gen-overlay" role="status" aria-live="polite">
              <span className="v2-node-gen-pill">
                <Loader2 size={12} className="v2-spin" />
                <span>{phaseLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="v2-node-gen-time">
                  <ElapsedTimer startedAt={activeGen.startedAt} />
                </span>
              </span>
            </div>
          )}
        </div>
      ) : activeGen ? (
        <div className="v2-node-media is-skeleton" data-canvas-drag-surface>
          <div className="v2-node-skeleton" role="status" aria-live="polite">
            <span className="v2-node-skeleton-icon" aria-hidden="true">
              <Loader2 size={20} className="v2-spin" />
            </span>
            <strong className="v2-node-skeleton-title">
              {phaseLabel} · <ElapsedTimer startedAt={activeGen.startedAt} />
            </strong>
            <small className="v2-node-skeleton-sub">
              {activeGen.origin === 'agent'
                ? ui('AI 助手发起 · 等待结果返回')
                : activeGen.modelName || ui('等待模型返回结果…')}
            </small>
          </div>
        </div>
      ) : (
        <div className="v2-node-media" data-canvas-drag-surface>
          <div className="v2-node-empty">
            {kindIcon(n.kind, 24)}
            <strong>{isVideo ? ui('视频分镜框') : ui('图片创作框')}</strong>
            <small>
              {isGen
                ? selected
                  ? ui('在下方创作条输入画面描述')
                  : ui('点击卡片即可在下方创作')
                : ui('等待输出')}
            </small>
          </div>
        </div>
      )}

      {/* Card Footer */}
      <footer className="v2-node-foot" data-canvas-drag-surface>
        <strong title={n.label}>{n.label}</strong>
        <span className={activeGen ? 'v2-foot-generating' : undefined}>
          {isGen
            ? activeGen
              ? (
                <>
                  {phaseLabel} · <ElapsedTimer startedAt={activeGen.startedAt} />
                </>
              )
              : r
                ? `v${versions.findIndex((x: any) => x.id === r.id) + 1}`
                : ui('待生成')
            : m?.type === 'video' && m.durationMs
              ? `${(m.durationMs / 1000).toFixed(1)}s`
              : isText
                ? ui('文本')
                : ui('参考')}
        </span>
      </footer>

      {/* Compact 1-Line Task Summary */}
      {isGen && (summaryParts.length > 0 || d.hasCardDraft) && (
        <div className="v2-node-summary" data-canvas-drag-surface>
          <span>{summaryParts.length ? summaryParts.join(' · ') : ui('已选中 · 在下方微调')}</span>
          {d.hasCardDraft && <span className="v2-node-draft-tag">{ui('有改动')}</span>}
        </div>
      )}

      {/* Compact 1-Line Video Tech & V2V Readiness Badge */}
      {!isGen && m?.type === 'video' && v2v && (
        <div className="v2-node-summary" data-canvas-drag-surface>
          <span>
            {[
              m.width && m.height ? `${m.width}×${m.height}` : null,
              m.fps ? `${Math.round(m.fps)}fps` : null,
              m.durationMs ? `${(m.durationMs / 1000).toFixed(1)}s` : null
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <span
            className={v2v.ready ? 'v2-v2v-ready' : 'v2-v2v-warn'}
            title={
              v2v.ready
                ? ui('已通过 Seedance 2.5 视频参考规格校验')
                : v2v.issues.map((item: Any) => item.fix || item.message).join(' ')
            }
          >
            {v2v.ready
              ? ui('V2V 就绪')
              : v2v.issues.some((item: Any) => item.code === 'BP_MEDIA_BYTES')
                ? ui('超出云端上限')
                : v2v.issues.some((item: Any) => item.code === 'BP_MEDIA_GEOMETRY')
                  ? ui('分辨率偏低')
                  : ui('需调整规格')}
          </span>
        </div>
      )}

      {/* Video Generation Progress */}
      {isVideo && isGen && (
        <VideoProgress
          progress={d.videoProgress}
          run={run}
          onStop={() => d.action({ type: 'run.cancel', runId: run.id })}
          onResume={() => d.queryRun(run.id)}
        />
      )}

      {/* Dependency / Failure Badge */}
      {(reviews.length > 0 ||
        n.dependencyIssues.length > 0 ||
        run?.state === 'failed' ||
        run?.state === 'submissionUnknown') && (
        <button
          type="button"
          className="nodrag"
          style={{
            width: 'calc(100% - 16px)',
            margin: '0 8px 8px',
            minHeight: 28,
            fontSize: 11.5,
            background: 'var(--v2-warn-soft)',
            color: 'var(--v2-warn)',
            borderColor: 'transparent',
            justifyContent: 'space-between'
          }}
          onClick={() => d.inspect('inputs')}
        >
          <span>
            {reviews.length || n.dependencyIssues.length
              ? ui('{count} 项来源变化待查看', { count: reviews.length + n.dependencyIssues.length })
              : ui(runStateLabel(run))}
          </span>
          <span>{ui('查看 →')}</span>
        </button>
      )}

      {/* Ports */}
      {ports.map((p: Any) => {
        const idx = inputs.findIndex((x: Any) => x.id === p.id);
        const incoming = g.edges.filter((e: Any) => e.target.portId === p.id);
        const top =
          p.direction === 'out'
            ? '50%'
            : inputs.length === 1
              ? '50%'
              : `${24 + idx * (56 / Math.max(1, inputs.length - 1))}%`;
        return (
          <div
            key={p.id}
            className={'v2-port nodrag ' + p.direction + (incoming.length ? ' connected' : '')}
            style={{ top }}
            data-port-id={p.id}
            data-node-id={n.id}
          >
            <Handle
              id={p.id}
              type={p.direction === 'in' ? 'target' : 'source'}
              position={p.direction === 'in' ? Position.Left : Position.Right}
              data-port-id={p.id}
              data-node-id={n.id}
              aria-label={ui('{code} {role} {dir}', {
                code: n.humanCode,
                role: roleLabel(p.key),
                dir: p.direction === 'in' ? ui('输入') : ui('输出')
              })}
            />
            <span className="v2-port-label">
              {roleLabel(p.key)}
              {incoming.length > 1 ? ` ×${incoming.length}` : ''}
            </span>
          </div>
        );
      })}

      {/* Optional Inline Prompt Quick-Edit Popover */}
      {d.inline && (
        <div
          className="nodrag nowheel"
          style={{
            position: 'absolute',
            top: 'calc(100% + 8px)',
            left: 0,
            right: 0,
            zIndex: 20,
            background: 'var(--v2-surface-solid)',
            border: '1px solid var(--v2-border-strong)',
            borderRadius: 14,
            padding: 10,
            boxShadow: 'var(--v2-shadow-md)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8
          }}
          onClick={e => e.stopPropagation()}
          onMouseDown={e => e.stopPropagation()}
          onKeyDown={e => {
            if (['Enter', ' '].includes(e.key)) e.stopPropagation();
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 12 }}>{ui('编辑提示词')}</strong>
            <button type="button" className="v2-ghost" style={{ minHeight: 24, padding: 2 }} onClick={d.cancelPrompt}>
              <X size={14} />
            </button>
          </div>
          <textarea
            autoFocus
            rows={4}
            maxLength={32000}
            value={d.inline.text}
            onChange={e => d.changePrompt(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
            <button type="button" style={{ minHeight: 28, fontSize: 12 }} onClick={d.cancelPrompt}>
              {ui('取消')}
            </button>
            <button
              type="button"
              className="v2-primary"
              style={{ minHeight: 28, fontSize: 12 }}
              disabled={d.busy}
              onClick={d.confirmPrompt}
            >
              <Check size={13} />
              <span>{ui('确认')}</span>
            </button>
          </div>
        </div>
      )}
    </article>
  );
});
