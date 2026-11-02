import 'server-only';

import {
  workspaceState,
  type DbTransaction,
  type WorkspaceState,
} from '@openlisten/core';
import { validRouteOutput } from '@openlisten/outputs';

import { serverConfig } from './serverConfig.ts';

export function currentState(
  tx: DbTransaction,
  workspaceId: string,
): Promise<WorkspaceState> {
  return workspaceState(
    tx,
    serverConfig().ENCRYPTION_KEY,
    workspaceId,
    validRouteOutput,
  );
}
