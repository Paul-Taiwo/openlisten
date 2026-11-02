import 'server-only';

import { effectiveConfig, type WorkspaceContext } from '@openlisten/core';

import { CONFIG_READABLE_STATES } from '../constants.ts';
import type { ReadyConfig } from '../types.ts';
import { settingsDb } from './settingsDb.ts';

export async function readyConfig(
  context: WorkspaceContext,
): Promise<ReadyConfig | null> {
  const scope = await settingsDb(context);
  if (!CONFIG_READABLE_STATES.includes(scope.state)) return null;
  const effective = await effectiveConfig(
    scope.db,
    process.env,
    scope.workspaceId,
  );
  return effective.status === 'ok'
    ? { config: effective.config, limits: effective.limits }
    : null;
}
