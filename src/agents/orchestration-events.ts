import { AsyncLocalStorage } from 'node:async_hooks';

export type OrchestrationEvent = {
  type: 'dispatch' | 'agent_start' | 'model_start' | 'token' | 'agent_complete' | 'agent_output' | 'handoff' | 'fallback' | 'error' | 'aborted';
  agent: string;
  target?: string;
  model?: string;
  content?: string;
  durationMs?: number;
};

type Context = { agent: string; emit: (event: OrchestrationEvent) => void };
const storage = new AsyncLocalStorage<Context>();

// Separate store for the request-level abort signal. It is set once at the top
// of a pipeline run and remains readable by every nested agent/LLM call,
// independent of the per-agent `withAgentContext` scopes.
const abortStorage = new AsyncLocalStorage<AbortSignal>();

export function withAgentContext<T>(agent: string, emit: Context['emit'], operation: () => Promise<T>): Promise<T> {
  return storage.run({ agent, emit }, operation);
}

export function emitAgentEvent(event: Omit<OrchestrationEvent, 'agent'>): void {
  const context = storage.getStore();
  if (context) context.emit({ ...event, agent: context.agent });
}

/** Runs `operation` with `signal` bound as the active abort signal for all nested work. */
export function withAbortSignal<T>(signal: AbortSignal | undefined, operation: () => Promise<T>): Promise<T> {
  return signal ? abortStorage.run(signal, operation) : operation();
}

/** Returns the abort signal active for the current async context, if any. */
export function currentAbortSignal(): AbortSignal | undefined {
  return abortStorage.getStore();
}

/** Throws an AbortError if the active signal has been aborted. Use at step boundaries. */
export function throwIfAborted(): void {
  if (abortStorage.getStore()?.aborted) {
    throw new DOMException('The operation was aborted.', 'AbortError');
  }
}

/** True when an error originated from request cancellation. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.message.toLowerCase().includes('aborted'));
}
