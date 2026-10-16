import { stoppableFetch } from '@openlisten/core';
import { resolveLlm, type LlmSetup } from '@openlisten/llm';

import type { Runtime } from '../types.ts';

export function jobLlm(runtime: Runtime, signal: AbortSignal): LlmSetup | null {
  const llm = resolveLlm(
    runtime.config,
    stoppableFetch(runtime.credentialed, signal),
  );
  return llm.status === 'ready' ? llm.setup : null;
}
