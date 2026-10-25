import 'server-only';

import {
  authorizeWorkspace,
  tenancyEnabled,
  type Capability,
  type Db,
  type DbTransaction,
} from '@openlisten/core';
import { cookies } from 'next/headers';

import { SESSION_COOKIE } from '../constants.ts';
import { serverAccounts } from '../server/serverAccounts.ts';
import type { ActionContext } from '../types.ts';

export function liveAuthority(context: ActionContext) {
  return async (
    db: Db | DbTransaction,
    capabilities: Capability[],
  ): Promise<boolean> => {
    const { principal } = context;
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (principal.kind !== 'session' || token === undefined) return false;
    const live = await serverAccounts().resolve(token, db);
    if (live?.sessionId !== principal.sessionId) return false;
    if (!tenancyEnabled() && !live.superAdmin) return false;
    const now = new Date();
    const results = await Promise.all(
      capabilities.map((capability) =>
        authorizeWorkspace(db, live, context.workspaceId, capability, now),
      ),
    );
    return results.every((result) => result !== null);
  };
}
