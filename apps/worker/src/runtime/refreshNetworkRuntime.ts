import { networkPolicyRevision, type Db } from '@openlisten/core';

import type { Runtime } from '../types.ts';

export async function refreshNetworkRuntime(
  db: Db,
  workspaceId: string,
  runtime: Runtime,
  rebuild: (networkRevision: number) => Runtime,
): Promise<Runtime> {
  const revision = await networkPolicyRevision(db, workspaceId);
  return revision === runtime.networkRevision ? runtime : rebuild(revision);
}
