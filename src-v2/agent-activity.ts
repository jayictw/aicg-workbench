// Pure helpers for the top-bar Agent activity HUD (V1.2.2 2.2).
// The broker status already carries `recentOperations` (last 8 canvas write intents); we diff them by requestId.

export type AgentOperation = {
  requestId?: string;
  commandId?: string;
  summary?: string;
  kind?: string;
  rejected?: boolean;
};

export type AgentActivity = {
  key: string;
  kind: 'execute' | 'undo' | 'merge';
  summary: string;
  rejected: boolean;
  count: number;
};

const opKey = (op: AgentOperation) => String(op.requestId ?? op.commandId ?? '') + (op.rejected ? ':rejected' : '');

/**
 * Returns the operations not seen before. The first call for a scope (seen === null) only seeds the set,
 * so opening a project never replays historical operations as "new".
 */
export function diffAgentOperations(seen: Set<string> | null, ops: unknown): { seen: Set<string>; fresh: AgentOperation[] } {
  const list = Array.isArray(ops) ? (ops as AgentOperation[]).filter(op => op && opKey(op).length > 0) : [];
  const next = new Set(seen ?? []);
  const fresh: AgentOperation[] = [];
  for (const op of list) {
    const key = opKey(op);
    if (!next.has(key)) {
      next.add(key);
      if (seen) fresh.push(op);
    }
  }
  return { seen: next, fresh };
}

export function latestAgentActivity(fresh: AgentOperation[]): AgentActivity | null {
  if (!fresh.length) return null;
  const last = fresh[fresh.length - 1];
  const kind = last.kind === 'undo' || last.kind === 'merge' ? last.kind : 'execute';
  return {
    key: opKey(last),
    kind,
    summary: typeof last.summary === 'string' ? last.summary.trim() : '',
    rejected: Boolean(last.rejected),
    count: fresh.length
  };
}

export function shortSummary(text: string, max = 36) {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : chars.join('');
}

export const AGENT_ACTIVITY_MS = 6000;
