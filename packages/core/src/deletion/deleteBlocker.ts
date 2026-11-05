import { sql } from 'drizzle-orm';

import {
  destinationAbandonments,
  destinationConnections,
  destinationRequests,
  oauthIntents,
  projects,
  providerCleanup,
  routes,
} from '../db/schema.ts';
import type { DbTransaction, DeleteBlocker } from '../types.ts';

export async function deleteBlocker(
  tx: DbTransaction,
  workspaceId: string,
  projectId: string | null = null,
): Promise<DeleteBlocker | null> {
  const owned =
    projectId === null
      ? sql`select ${projects.id} from ${projects} where ${projects.workspaceId} = ${workspaceId}`
      : sql`select ${projects.id} from ${projects} where ${projects.workspaceId} = ${workspaceId} and ${projects.id} = ${projectId}`;
  const [row] = await tx.execute<{
    destinations: boolean;
    connecting: boolean;
    cleanup: boolean;
    linear: boolean;
  }>(sql`select
    exists (select 1 from ${routes} where ${routes.projectId} in (${owned}) and ${routes.connectionId} is not null)
      or exists (select 1 from ${destinationConnections} where ${destinationConnections.projectId} in (${owned}) and ${destinationConnections.state} <> 'disconnected') as destinations,
    exists (select 1 from ${oauthIntents} where ${oauthIntents.projectId} in (${owned}) and (${oauthIntents.state} in ('pending', 'exchanging', 'staged') or ${oauthIntents.grantDisposeAfter} is not null)) as connecting,
    exists (select 1 from ${providerCleanup} where ${providerCleanup.projectId} in (${owned}) and ${providerCleanup.state} in ('pending', 'running')) as cleanup,
    exists (select 1 from ${destinationRequests} where ${destinationRequests.projectId} in (${owned}) and ${destinationRequests.state} <> 'finished')
      or exists (select 1 from ${destinationConnections} where ${destinationConnections.projectId} in (${owned}) and ${destinationConnections.refreshState} <> 'idle')
      or exists (select 1 from ${destinationAbandonments} where ${destinationAbandonments.projectId} in (${owned}) and ${destinationAbandonments.credentialsDisposedAt} is null) as linear`);
  if (row === undefined) throw new Error('Delete check returned no row');
  if (row.destinations) return 'destinations';
  if (row.connecting) return 'connecting';
  if (row.cleanup) return 'cleanup';
  if (row.linear) return 'linear';
  return null;
}
