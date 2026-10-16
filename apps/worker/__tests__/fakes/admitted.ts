import {
  DEFAULT_WORKSPACE_ID,
  type Config,
  type OperatorLimits,
  type RegionPack,
} from '@openlisten/core';
import type { LlmSetup } from '@openlisten/llm';

import type { WorkspaceAdmission } from '../../src/types.ts';

export function admitted(runtime: {
  config: Config;
  limits: OperatorLimits;
  llm?: LlmSetup | null;
  packs?: RegionPack[];
}): WorkspaceAdmission {
  return {
    kind: 'run',
    workspaceId: DEFAULT_WORKSPACE_ID,
    runtime: {
      workspaceId: DEFAULT_WORKSPACE_ID,
      networkRevision: 0,
      packs: runtime.packs ?? [],
      config: runtime.config,
      limits: runtime.limits,
      pollers: {},
      llm: runtime.llm ?? null,
      jev: null,
      llmStatus: 'test',
      jevStatus: 'test',
      credentialed: () => Promise.reject(new Error('no network in tests')),
    },
  };
}
