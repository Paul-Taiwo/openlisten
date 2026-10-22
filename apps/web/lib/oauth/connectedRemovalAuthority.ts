import 'server-only';

import type { DbTransaction, WorkspaceContext } from '@openlisten/core';

import { cookies } from 'next/headers';

import { SESSION_COOKIE } from '../constants.ts';
import { liveRouteAuthority } from './liveRouteAuthority.ts';

export function connectedRemovalAuthority(
  context: WorkspaceContext,
  workspaceId: string,
): (tx: DbTransaction) => Promise<boolean> {
  return async (tx) => {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const { principal } = context;
    if (principal.kind !== 'session' || token === undefined) return false;
    return liveRouteAuthority(token, principal.sessionId)(tx, workspaceId);
  };
}
