import 'server-only';

import { classifySettings, type WorkspaceContext } from '@openlisten/core';

import { settingsDb } from '../server/settingsDb.ts';
import type { ConnectionsStatus } from '../types.ts';
import { connectionsStatus } from './connectionsStatus.ts';

export async function settingsStatus(
  context: WorkspaceContext,
): Promise<ConnectionsStatus> {
  const { db, workspaceId, state } = await settingsDb(context);
  const health = await classifySettings(db, process.env, workspaceId);
  return connectionsStatus(state, health.status);
}
