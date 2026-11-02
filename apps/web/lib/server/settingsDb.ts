import 'server-only';

import { workspaceState, type WorkspaceContext } from '@openlisten/core';
import { validRouteOutput } from '@openlisten/outputs';

import type { SettingsScope } from '../types.ts';
import { serverConfig } from './serverConfig.ts';
import { serverDb } from './serverDb.ts';

export async function settingsDb(
  context: WorkspaceContext,
): Promise<SettingsScope> {
  const { workspaceId } = context;
  const db = serverDb();
  return {
    db,
    workspaceId,
    state: await workspaceState(
      db,
      serverConfig().ENCRYPTION_KEY,
      workspaceId,
      validRouteOutput,
    ),
  };
}
