import type {
  Config,
  Db,
  Logger,
  RegionPack,
  OperatorLimits,
} from '@openlisten/core';
import { workspaceFetch } from '@openlisten/core';
import { resolveJev, resolveLlm } from '@openlisten/llm';

import { createPollers } from '../polling/createPollers.ts';
import type { Runtime } from '../types.ts';

export function buildRuntime(
  db: Db,
  config: Config,
  limits: OperatorLimits,
  logger: Logger,
  packs: RegionPack[],
  now: () => Date,
  workspaceId: string,
  networkRevision: number,
): Runtime {
  const credentialed = workspaceFetch(db, workspaceId, 'credentialed');
  const llm = resolveLlm(config, credentialed);
  const jev = resolveJev(config, credentialed);
  return {
    workspaceId,
    networkRevision,
    packs,
    config,
    limits,
    pollers: createPollers(db, config, limits, logger, packs, now, workspaceId),
    llm: llm.status === 'ready' ? llm.setup : null,
    jev: jev.status === 'ready' ? jev.setup : null,
    llmStatus: llm.status === 'ready' ? 'ready' : llm.reason,
    jevStatus: jev.status === 'ready' ? 'ready' : jev.reason,
    credentialed,
  };
}
