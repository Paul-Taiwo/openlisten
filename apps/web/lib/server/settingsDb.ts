import 'server-only';

import {
  readOperatorSettings,
  rebindWorkspace,
  workspaceState,
  type WorkspaceContext,
} from '@openlisten/core';
import { validRouteOutput } from '@openlisten/outputs';

import type { SettingsScope } from '../types.ts';
import { serverConfig } from './serverConfig.ts';
import { serverDb } from './serverDb.ts';
import { serverLogger } from './serverLogger.ts';

export async function settingsDb(
  context: WorkspaceContext,
): Promise<SettingsScope> {
  const { workspaceId } = context;
  const db = serverDb();
  if ((await readOperatorSettings(db)).status !== 'pending') {
    globalThis.openlistenClients ??= {};
    const rebinds = (globalThis.openlistenClients.rebinds ??= new Map<
      string,
      Promise<void>
    >());
    const pending =
      rebinds.get(workspaceId) ??
      rebindWorkspace(db, process.env, workspaceId, validRouteOutput).then(
        (outcome) => {
          serverLogger().info(
            { workspaceId, outcome },
            'Stored secrets checked',
          );
        },
        (error: unknown) => {
          rebinds.delete(workspaceId);
          throw error;
        },
      );
    rebinds.set(workspaceId, pending);
    await pending;
  }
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
