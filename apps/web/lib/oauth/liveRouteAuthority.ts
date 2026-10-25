import 'server-only';

import {
  authorizeWorkspace,
  tenancyEnabled,
  type DbTransaction,
} from '@openlisten/core';

import { serverAccounts } from '../server/serverAccounts.ts';

export function liveRouteAuthority(token: string, sessionId: string) {
  return async (tx: DbTransaction, workspaceId: string): Promise<boolean> => {
    const live = await serverAccounts().resolve(token, tx);
    if (live?.sessionId !== sessionId) return false;
    if (!tenancyEnabled() && !live.superAdmin) return false;
    return (
      (await authorizeWorkspace(
        tx,
        live,
        workspaceId,
        'manage-routes',
        new Date(),
      )) !== null
    );
  };
}
