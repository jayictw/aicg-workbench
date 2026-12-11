// Pure helpers for renderer command-id reconciliation and state snapshot merging.

/**
 * Decides whether a pending `commandId` can be safely cleared after an explicit
 * `{ ok: false, error }` IPC response from the main process.
 *
 * - `'applied'` / `'rejected'`: main process recorded a terminal receipt.
 * - `'not-found'`: when the IPC call itself returned a structured `{ ok: false }`
 *   rejection, main process blocked the command before mutating the graph
 *   (e.g. `HOST_BUSY`, `APP_BUSY`, `EXIT_PENDING`, `READ_ONLY`, or envelope validation),
 *   so keeping `commandId` would permanently deadlock the session.
 * - Any other status (e.g. `'unknown'` when `queryCommand` itself failed): keep
 *   `commandId` so the next action reconciles before issuing a new command.
 */
export function shouldClearCommandIdAfterRejection(queryStatus: unknown): boolean {
  return queryStatus === 'applied' || queryStatus === 'rejected' || queryStatus === 'not-found';
}

/**
 * Preserves existing `pendingGenerations` for the same project/graph if an incoming
 * state snapshot omitted the field (defensive guard alongside main-process `withProviderState`).
 */
export function mergePendingGenerations<T extends Record<string, any>>(
  nextState: T,
  prevState: T | null | undefined
): T {
  if (!nextState || typeof nextState !== 'object' || Object.hasOwn(nextState, 'pendingGenerations')) {
    return nextState;
  }
  const sameScope =
    !nextState.contextChanged &&
    Boolean(nextState.graph?.projectId) &&
    nextState.graph?.projectId === prevState?.graph?.projectId &&
    nextState.graph?.graphId === prevState?.graph?.graphId;
  return {
    ...nextState,
    pendingGenerations: sameScope ? (prevState?.pendingGenerations ?? {}) : {}
  };
}
