'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const media = require('./media.cjs');
const { boundary } = require('./unified-repository.cjs');
const { proposalUid } = require('./mcp/broker.cjs');
const { bounds, overlap, V_GAP } = require('../shared/initial-layout.cjs');

const MAX_COORD = 100000;

function pickAdjacentPosition(graph, sourceNode, measurements) {
  const current =
    measurements &&
    measurements.projectId === graph.projectId &&
    measurements.graphId === graph.graphId &&
    measurements.graphRevision === graph.revision
      ? measurements.byId
      : null;

  const occupied = graph.nodes.map(n => ({
    id: n.id,
    x: n.position.x,
    y: n.position.y,
    ...bounds(n, current?.[n.id])
  }));
  const srcBox = occupied.find(b => b.id === sourceNode.id) ?? {
    x: sourceNode.position.x,
    y: sourceNode.position.y,
    ...bounds(sourceNode, current?.[sourceNode.id])
  };
  const newSize = bounds({ kind: 'asset.image', payload: {} });
  const baseX = Math.min(MAX_COORD - newSize.width, Math.max(-MAX_COORD, Math.round(srcBox.x + srcBox.width + 64)));
  let y = Math.round(srcBox.y);

  for (let tries = 0; tries < occupied.length + 12; tries++) {
    const candidate = { x: baseX, y, ...newSize };
    if (Math.abs(candidate.x) > MAX_COORD || Math.abs(candidate.y) > MAX_COORD) break;
    const hits = occupied.filter(b => overlap(candidate, b));
    if (!hits.length) return { x: candidate.x, y: candidate.y };
    y = Math.round(Math.max(...hits.map(b => b.y + b.height)) + V_GAP);
  }
  return { x: baseX, y: Math.max(-MAX_COORD, Math.min(MAX_COORD, Math.round(srcBox.y))) };
}

function makeFrame0Label(graph, baseLabel, uniqueName) {
  const suffix = ' 首帧';
  const trimmed = String(baseLabel || '视频').trim();
  const maxBase = 140 - suffix.length;
  const stem = trimmed.length > maxBase ? trimmed.slice(0, maxBase) : trimmed;
  return uniqueName(graph, `${stem}${suffix}`);
}

/**
 * Deterministically extract frame 0 PNG from a verified video node and atomically
 * import it as an adjacent asset.image node with originLinks provenance.
 */
async function extractFirstFrame(host, params, options = {}) {
  const s = host?.active?.();
  if (!s) throw media.error('PROJECT_SCOPE', '請先開啟可用專案');
  s.requireWritable();
  s.core.exact(params, ['projectId', 'graphId', 'nodeId', 'expectedRevision', 'requestId']);
  s.core.id(params.projectId);
  s.core.id(params.graphId);
  s.core.id(params.nodeId);
  s.core.id(params.requestId);
  if (!Number.isSafeInteger(params.expectedRevision) || params.expectedRevision < 0) {
    throw media.error('SCHEMA', '版本格式不合法');
  }
  if (params.projectId !== s.graph.projectId || params.graphId !== s.graph.graphId) {
    throw media.error('GRAPH_SCOPE', '請求不屬於目前畫布');
  }

  const commandId =
    'cmd-frame0-' +
    media.hash(`${host.repo.identity.libraryId}|${s.graph.projectId}|${params.requestId}`).slice(0, 48);

  const prior = s.queryCommand(commandId);
  if (prior && prior.status === 'applied') {
    const createdNodeId = prior.createdIds?.[0];
    const origin = host.data?.business?.canvasSection?.originLinks?.[s.graph.projectId]?.[createdNodeId];
    if (origin && origin.sourceNodeId !== params.nodeId) {
      throw media.error('IDEMPOTENCY_CONFLICT', '相同 requestId 已綁定另一來源影片');
    }
    const createdNode = s.graph.nodes.find(x => x.id === createdNodeId);
    const createdMeta = createdNode ? s.graph.mediaVersions[createdNode.payload.mediaVersionId] : null;
    return {
      commandId,
      nodeId: createdNodeId ?? null,
      mediaVersionId: createdNode?.payload?.mediaVersionId ?? null,
      label: createdNode?.label ?? null,
      sha256: createdMeta?.sha256 ?? null,
      width: createdMeta?.width ?? null,
      height: createdMeta?.height ?? null,
      sourceNodeId: params.nodeId,
      createdIds: prior.createdIds ?? [],
      duplicate: true,
      state: s.read()
    };
  }
  if (prior && prior.status === 'rejected') {
    throw media.error(prior.errors?.[0]?.code ?? 'FRAME_EXTRACT_FAILED', prior.errors?.[0]?.message ?? '原提取請求已失敗');
  }

  if (params.expectedRevision !== s.graph.revision) {
    throw media.error('REVISION_CONFLICT', `畫布已更新至 v${s.graph.revision}，請重新嘗試提取首幀`);
  }

  const sourceNode = s.graph.nodes.find(n => n.id === params.nodeId);
  if (!sourceNode) throw media.error('REFERENCE_MISSING', '來源影片節點不存在');

  let mediaVersionId = null;
  if (sourceNode.kind === 'asset.video') {
    mediaVersionId = sourceNode.payload?.mediaVersionId ?? null;
  } else if (sourceNode.kind === 'generate.video' || sourceNode.kind === 'output.video') {
    const rid = sourceNode.payload?.selectedResultId ?? sourceNode.payload?.previewResultId ?? sourceNode.payload?.resultId;
    const res = rid ? s.graph.results?.[rid] : null;
    mediaVersionId = res?.mediaVersionId ?? null;
  }
  const sourceMeta = mediaVersionId ? s.graph.mediaVersions?.[mediaVersionId] : null;
  if (!sourceMeta || sourceMeta.type !== 'video') {
    throw media.error('FRAME_EXTRACT_TARGET', '請選擇已驗證的影片節點以提取第 0 幀');
  }

  s.checkMediaBytes(sourceMeta);
  const mediaPath = boundary(s.repo.contentPath(sourceMeta));

  await fsp.mkdir(s.repo.staging, { recursive: true });
  const tempPng = path.join(s.repo.staging, `frame0-${crypto.randomUUID()}.png`);
  let stagedToken = null;

  try {
    const ffmpegArgs = [
      '-hide_banner',
      '-v', 'error',
      '-nostdin',
      '-n',
      '-protocol_whitelist', 'file,pipe',
      '-i', mediaPath,
      '-frames:v', '1',
      '-f', 'image2',
      '-vcodec', 'png',
      tempPng
    ];
    if (typeof options.runFfmpeg === 'function') {
      await options.runFfmpeg(ffmpegArgs);
    } else {
      await media.run('ffmpeg', ffmpegArgs);
    }

    if (!fs.existsSync(tempPng)) {
      throw media.error('FRAME_EXTRACT_FAILED', '無法從該影片提取第 0 幀 PNG');
    }

    options.guard?.();
    if (s.graph.revision !== params.expectedRevision) {
      throw media.error('REVISION_CONFLICT', '提取期間畫布已變更，請重試');
    }

    const staged = await s.prepare(tempPng);
    stagedToken = staged.token;
    const stage = s.stages.get(stagedToken);
    if (!stage || staged.metadata.type !== 'image' || staged.metadata.mime !== 'image/png') {
      throw media.error('FRAME_EXTRACT_FAILED', '提取出的首幀不是有效 PNG 圖片');
    }

    const { uniqueName } = await import('../shared/canvas-names.mjs');
    const label = makeFrame0Label(s.graph, sourceNode.label, uniqueName);
    const position = pickAdjacentPosition(s.graph, sourceNode, options.measurements);

    const operation = {
      type: 'asset.import',
      metadata: { ...staged.metadata, name: `${label}.png` },
      classification: 'generic',
      label,
      source: {
        kind: 'local-user-image',
        sourceId: 'frame0-' + sourceMeta.sha256.slice(0, 16),
        name: `${label}.png`,
        sha256: staged.metadata.sha256
      },
      position,
      identityPolicy: 'distinct-source'
    };

    const envelope = {
      commandVersion: 1,
      commandId,
      projectId: s.graph.projectId,
      graphId: s.graph.graphId,
      expectedRevision: params.expectedRevision,
      operation
    };

    const receipt = await s.applyProposal(
      envelope,
      [stage],
      {
        actor: 'local-gui-session',
        proposer: 'local-video-frame-extract',
        confirmer: 'local-gui-session',
        origin: 'video-first-frame-extract',
        imports: [
          {
            name: `${label}.png`,
            sha256: staged.metadata.sha256,
            source: 'local-user-image',
            provision: 'video-first-frame'
          }
        ],
        makeUid: () => proposalUid(commandId)
      },
      () => {
        options.guard?.();
        s.requireWritable();
      }
    );

    const createdNodeId = receipt.createdIds[0];
    const createdNode = s.graph.nodes.find(n => n.id === createdNodeId);

    // Persist originLinks provenance linking the frame-0 image node back to its source video
    if (host.data?.business?.canvasSection) {
      host.data.business.canvasSection.originLinks ??= {};
      host.data.business.canvasSection.originLinks[s.graph.projectId] ??= {};
      host.data.business.canvasSection.originLinks[s.graph.projectId][createdNodeId] = {
        kind: 'video-first-frame',
        sourceNodeId: sourceNode.id,
        sourceMediaVersionId: mediaVersionId,
        sourceSha256: sourceMeta.sha256,
        frameIndex: 0,
        extractedSha256: staged.metadata.sha256,
        at: new Date().toISOString()
      };
      host.data.editRevision++;
    }

    options.onExtracted?.();

    return {
      commandId,
      nodeId: createdNodeId,
      mediaVersionId: createdNode?.payload?.mediaVersionId ?? null,
      label: createdNode?.label ?? label,
      sha256: staged.metadata.sha256,
      width: staged.metadata.width,
      height: staged.metadata.height,
      sourceNodeId: sourceNode.id,
      createdIds: receipt.createdIds,
      duplicate: false,
      state: s.read()
    };
  } finally {
    if (stagedToken) {
      await s.cancel(stagedToken).catch(() => {});
    }
    await fsp.unlink(tempPng).catch(() => {});
  }
}

module.exports = { extractFirstFrame, pickAdjacentPosition };
