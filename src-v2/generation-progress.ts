// Pure helpers for in-flight generation progress on canvas task cards (V1.2.2 2.3).

export type PendingGenerationInfo = {
  startedAt: number;
  phase?: 'submitting' | 'polling' | 'downloading' | string;
  provider?: string;
  modelName?: string;
  origin?: 'user' | 'agent' | string;
  operationId?: string | null;
};

export type ActiveGenerationState = {
  startedAt: number;
  phase: 'submitting' | 'polling' | 'downloading';
  provider: string;
  modelName: string;
  origin: 'user' | 'agent';
  operationId: string | null;
};

const parseStartedAt = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return null;
};

/**
 * Unifies running state from BytePlus / local mock runs (`run.state === 'running'`)
 * and main-process tracked generic-provider runs (`pendingGen`).
 */
export function resolveActiveGeneration(
  run: { state?: string; createdAt?: string; mode?: string } | null | undefined,
  pendingGen: PendingGenerationInfo | null | undefined,
  now = Date.now()
): ActiveGenerationState | null {
  if (pendingGen && typeof pendingGen === 'object') {
    const phase =
      pendingGen.phase === 'downloading'
        ? 'downloading'
        : pendingGen.phase === 'polling'
          ? 'polling'
          : 'submitting';
    return {
      startedAt: parseStartedAt(pendingGen.startedAt) ?? now,
      phase,
      provider: typeof pendingGen.provider === 'string' ? pendingGen.provider : '',
      modelName: typeof pendingGen.modelName === 'string' ? pendingGen.modelName : '',
      origin: pendingGen.origin === 'agent' ? 'agent' : 'user',
      operationId: typeof pendingGen.operationId === 'string' ? pendingGen.operationId : null
    };
  }
  if (run?.state === 'running') {
    return {
      startedAt: parseStartedAt(run.createdAt) ?? now,
      phase: 'submitting',
      provider: typeof run.mode === 'string' && run.mode.startsWith('byteplus-') ? 'byteplus' : '',
      modelName: '',
      origin: 'user',
      operationId: null
    };
  }
  return null;
}

/** Formats elapsed seconds compactly: `0s`, `18s`, `1m 05s`. */
export function formatElapsed(startedAt: number, now = Date.now()): string {
  const secs = Math.max(0, Math.floor((now - startedAt) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

export type GenerationPhaseToken = 'downloading' | 'polling' | 'regenerating' | 'generating';

export function generationPhaseToken(
  phase: ActiveGenerationState['phase'],
  hasExistingMedia: boolean
): GenerationPhaseToken {
  if (phase === 'downloading') return 'downloading';
  if (phase === 'polling') return 'polling';
  return hasExistingMedia ? 'regenerating' : 'generating';
}
