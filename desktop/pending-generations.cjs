'use strict';

// Tracks in-flight generic-provider generations in the main process (V1.2.2 2.3) so canvas cards
// can display a shimmer skeleton and live elapsed counter even when the Prompt Dock is closed or
// an MCP agent initiated the run. Scoped strictly by projectId|graphId|nodeId; memory-only (no
// SQLite schema or persistence changes).

const DEFAULT_TTL_MS = 30 * 60 * 1000;

class PendingGenerations {
  constructor({ onChange = () => {}, ttlMs = DEFAULT_TTL_MS, now = () => Date.now() } = {}) {
    this.entries = new Map();
    this.onChange = onChange;
    this.ttlMs = ttlMs;
    this.now = now;
  }

  key(projectId, graphId, nodeId) {
    if (!projectId || !graphId || !nodeId) return null;
    return `${projectId}|${graphId}|${nodeId}`;
  }

  prune() {
    const cutoff = this.now() - this.ttlMs;
    let removed = false;
    for (const [k, v] of this.entries) {
      if (v.updatedAt < cutoff) {
        this.entries.delete(k);
        removed = true;
      }
    }
    return removed;
  }

  start({ projectId, graphId, nodeId, provider = '', modelName = '', origin = 'user', phase = 'submitting', operationId = null, startedAt } = {}) {
    const k = this.key(projectId, graphId, nodeId);
    if (!k) return null;
    const t = this.now();
    const ts = Number.isFinite(startedAt) && startedAt > 0 ? startedAt : t;
    const entry = {
      projectId,
      graphId,
      nodeId,
      provider: String(provider || ''),
      modelName: String(modelName || ''),
      origin: origin === 'agent' ? 'agent' : 'user',
      phase: phase || 'submitting',
      operationId: operationId ? String(operationId) : null,
      startedAt: ts,
      updatedAt: t
    };
    this.entries.set(k, entry);
    this.onChange();
    return entry;
  }

  update({ projectId, graphId, nodeId, phase, operationId, provider, modelName, startedAt } = {}) {
    const k = this.key(projectId, graphId, nodeId);
    if (!k) return null;
    const prev = this.entries.get(k);
    const t = this.now();
    const parsedStart = Number.isFinite(startedAt) && startedAt > 0 ? startedAt : null;
    const next = {
      projectId,
      graphId,
      nodeId,
      provider: provider !== undefined ? String(provider || '') : (prev?.provider ?? ''),
      modelName: modelName !== undefined ? String(modelName || '') : (prev?.modelName ?? ''),
      origin: prev?.origin ?? 'user',
      phase: phase || prev?.phase || 'polling',
      operationId: operationId ? String(operationId) : (prev?.operationId ?? null),
      startedAt: prev ? Math.min(prev.startedAt, parsedStart ?? prev.startedAt) : (parsedStart ?? t),
      updatedAt: t
    };
    this.entries.set(k, next);
    this.onChange();
    return next;
  }

  finish({ projectId, graphId, nodeId, operationId = null } = {}) {
    const k = this.key(projectId, graphId, nodeId);
    if (!k) return false;
    const prev = this.entries.get(k);
    if (!prev) return false;
    // Do not clear a newer generation if a stale completion arrives for an older operationId.
    if (operationId && prev.operationId && prev.operationId !== String(operationId)) return false;
    this.entries.delete(k);
    this.onChange();
    return true;
  }

  clearScope(projectId, graphId) {
    let changed = false;
    for (const [k, v] of this.entries) {
      if (v.projectId === projectId && (!graphId || v.graphId === graphId)) {
        this.entries.delete(k);
        changed = true;
      }
    }
    if (changed) this.onChange();
    return changed;
  }

  clearAll() {
    if (!this.entries.size) return false;
    this.entries.clear();
    this.onChange();
    return true;
  }

  forGraph(graph) {
    this.prune();
    if (!graph?.projectId || !graph?.graphId || !Array.isArray(graph.nodes)) return {};
    const nodeIds = new Set(graph.nodes.map(n => n.id));
    const out = {};
    for (const entry of this.entries.values()) {
      if (entry.projectId === graph.projectId && entry.graphId === graph.graphId && nodeIds.has(entry.nodeId)) {
        out[entry.nodeId] = {
          startedAt: entry.startedAt,
          phase: entry.phase,
          provider: entry.provider,
          modelName: entry.modelName,
          origin: entry.origin,
          operationId: entry.operationId
        };
      }
    }
    return out;
  }
}

module.exports = { PendingGenerations, DEFAULT_TTL_MS };
