import {
  effectiveConfig,
  loadBootstrapConfig,
  rebindWorkspace,
  soleWorkspace,
  workspaceState,
  type Db,
  type Logger,
} from '@openlisten/core';
import { validRouteOutput } from '@openlisten/outputs';

import type { LoadedSettings } from '../types.ts';

export async function loadSettings(
  db: Db,
  env: NodeJS.ProcessEnv,
  logger: Logger,
): Promise<LoadedSettings> {
  const workspaceId = await soleWorkspace(db);
  const outcome = await rebindWorkspace(db, env, workspaceId, validRouteOutput);
  logger.info({ workspaceId, outcome }, 'Stored secrets checked');
  const state = await workspaceState(
    db,
    loadBootstrapConfig(env).ENCRYPTION_KEY,
    workspaceId,
    validRouteOutput,
  );
  if (state !== 'ready' && state !== 'locked')
    throw new Error(`Workspace ${workspaceId} is not ready: ${state}`);
  return {
    workspaceId,
    locked: state === 'locked',
    loaded: await effectiveConfig(db, env, workspaceId),
  };
}
