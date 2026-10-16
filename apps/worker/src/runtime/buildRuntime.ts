import type {
  Config,
  Logger,
  RegionPack,
  OperatorLimits,
} from '@openlisten/core';
import { resolveJev, resolveLlm } from '@openlisten/llm';

import { createPollers } from '../polling/createPollers.ts';
import type { Runtime } from '../types.ts';

export function buildRuntime(
  config: Config,
  limits: OperatorLimits,
  logger: Logger,
  packs: RegionPack[],
  now: () => Date,
): Runtime {
  const llm = resolveLlm(config);
  const jev = resolveJev(config);
  return {
    config,
    limits,
    pollers: createPollers(config, limits, logger, packs, now),
    llm: llm.status === 'ready' ? llm.setup : null,
    jev: jev.status === 'ready' ? jev.setup : null,
    llmStatus: llm.status === 'ready' ? 'ready' : llm.reason,
    jevStatus: jev.status === 'ready' ? 'ready' : jev.reason,
  };
}
