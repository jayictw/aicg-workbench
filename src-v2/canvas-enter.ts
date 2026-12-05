// Staggered entrance plan for nodes/edges that appear together in one canvas snapshot (V1.2.2 2.2).
// Typical source: an MCP agent applying a batch of create_node / relation changes, which arrives as a single
// full snapshot and previously popped in all at once.

export const ENTER_MAX_STEP = 8;
export const ENTER_HOLD_MS = 1600;

type GraphLike = {
  projectId?: string;
  graphId?: string;
  nodes?: { id: string }[];
  edges?: { id: string; source?: { nodeId?: string }; target?: { nodeId?: string } }[];
};

export type EnterPlan = { nodes: Map<string, number>; edges: Map<string, number> };

const scopeOf = (g: GraphLike) => `${g.projectId ?? ''}|${g.graphId ?? ''}`;

/**
 * Nodes keep their snapshot order and get steps 0..8 (120 ms apart in CSS); each new edge enters one step after
 * the later of its new endpoints. Nothing animates on first load, on a project/graph switch, or when only a
 * single item appears (e.g. the user drops one card).
 */
export function planEntrance(prev: GraphLike | null | undefined, next: GraphLike | null | undefined): EnterPlan {
  const plan: EnterPlan = { nodes: new Map(), edges: new Map() };
  if (!prev || !next || scopeOf(prev) !== scopeOf(next)) return plan;
  const oldNodes = new Set((prev.nodes ?? []).map(n => n.id));
  const oldEdges = new Set((prev.edges ?? []).map(e => e.id));
  const newNodes = (next.nodes ?? []).filter(n => !oldNodes.has(n.id));
  const newEdges = (next.edges ?? []).filter(e => !oldEdges.has(e.id));
  if (newNodes.length + newEdges.length < 2) return plan;
  newNodes.forEach((n, i) => plan.nodes.set(n.id, Math.min(i, ENTER_MAX_STEP)));
  for (const e of newEdges) {
    const s = plan.nodes.get(e.source?.nodeId ?? '') ?? -1;
    const t = plan.nodes.get(e.target?.nodeId ?? '') ?? -1;
    plan.edges.set(e.id, Math.min(Math.max(s, t) + 1, ENTER_MAX_STEP));
  }
  return plan;
}

export type EnterRegistry = { nodes: Map<string, { step: number; until: number }>; edges: Map<string, { step: number; until: number }> };

export function createEnterRegistry(): EnterRegistry {
  return { nodes: new Map(), edges: new Map() };
}

/** Records a plan and drops expired entries; entries live long enough to survive follow-up snapshot refreshes. */
export function registerEntrance(reg: EnterRegistry, plan: EnterPlan, now: number) {
  for (const map of [reg.nodes, reg.edges]) {
    for (const [id, v] of map) if (v.until <= now) map.delete(id);
  }
  for (const [id, step] of plan.nodes) reg.nodes.set(id, { step, until: now + ENTER_HOLD_MS });
  for (const [id, step] of plan.edges) reg.edges.set(id, { step, until: now + ENTER_HOLD_MS });
}

export function enterStep(map: Map<string, { step: number; until: number }>, id: string, now: number): number {
  const v = map.get(id);
  return v && v.until > now ? v.step : -1;
}

export const enterClass = (step: number) => (step >= 0 ? `v2-enter v2-enter-${step}` : undefined);
