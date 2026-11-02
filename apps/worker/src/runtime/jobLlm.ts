import { stoppableFetch } from '@openlisten/core';
import { resolveLlm, type LlmSetup } from '@openlisten/llm';

import type { Runtime } from '../types.ts';
import { countedFetch } from './countedFetch.ts';

export function jobLlm(
  runtime: Runtime,
  signal: AbortSignal,
  onRequest: () => void = () => undefined,
): LlmSetup | null {
  const llm = resolveLlm(
    runtime.config,
    stoppableFetch(countedFetch(runtime.credentialed, onRequest), signal),
  );
  return llm.status === 'ready' ? llm.setup : null;
}
