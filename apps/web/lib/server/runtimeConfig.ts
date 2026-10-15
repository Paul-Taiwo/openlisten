import 'server-only';

import {
  effectiveConfig,
  loadBootstrapConfig,
  UNREADABLE_SETTINGS,
  type EffectiveConfig,
  type WorkspaceContext,
} from '@openlisten/core';

import { settingsDb } from './settingsDb.ts';

export async function runtimeConfig(
  context: WorkspaceContext,
): Promise<EffectiveConfig> {
  const scope = await settingsDb(context);
  if (scope.state !== 'ready')
    return {
      status: 'unreadable',
      config: loadBootstrapConfig(process.env),
      revision: 0,
      problems: [UNREADABLE_SETTINGS],
    };
  return effectiveConfig(scope.db, process.env, scope.workspaceId);
}
