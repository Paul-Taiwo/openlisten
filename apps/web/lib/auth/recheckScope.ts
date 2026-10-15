import 'server-only';

import {
  authorizeWorkspace,
  type Capability,
  type Db,
  type DbTransaction,
} from '@openlisten/core';

import type { ActionContext } from '../types.ts';

export async function recheckScope(
  db: Db | DbTransaction,
  context: ActionContext,
  capabilities: Capability[] = context.capabilities,
): Promise<boolean> {
  const now = new Date();
  const results = await Promise.all(
    capabilities.map((capability) =>
      authorizeWorkspace(
        db,
        context.principal,
        context.workspaceId,
        capability,
        now,
      ),
    ),
  );
  return results.every((result) => result !== null);
}
