import { stoppableFetch } from '@openlisten/core';
import { resolveJev, type JevSetup } from '@openlisten/llm';

import type { Runtime } from '../types.ts';

export function jobJev(runtime: Runtime, signal: AbortSignal): JevSetup | null {
  const jev = resolveJev(
    runtime.config,
    stoppableFetch(runtime.credentialed, signal),
  );
  return jev.status === 'ready' ? jev.setup : null;
}
