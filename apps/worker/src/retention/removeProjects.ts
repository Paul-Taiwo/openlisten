import { schema, type DbTransaction } from '@openlisten/core';
import { inArray, sql, type SQL } from 'drizzle-orm';

const {
  briefs,
  destinationAbandonments,
  destinationConnections,
  destinationRemovalEvidence,
  destinationRequests,
  mentions,
  oauthIntents,
  projects,
  providerCleanup,
} = schema;

export async function removeProjects(
  tx: DbTransaction,
  scope: SQL,
): Promise<boolean> {
  const owned = tx.select({ id: projects.id }).from(projects).where(scope);
  const free = tx
    .select({ id: projects.id })
    .from(projects)
    .where(scope)
    .for('update', { skipLocked: true });
  const [pinned] = await tx.execute<{ held: boolean }>(
    sql`select (select count(*) from (${owned}) as every) <> (select count(*) from (${free}) as free) as held`,
  );
  if (pinned?.held !== false) return false;
  const [late] = await tx
    .select({ id: mentions.id })
    .from(mentions)
    .where(inArray(mentions.projectId, owned))
    .limit(1);
  if (late !== undefined) return false;
  const [sending] = await tx.execute<{ held: boolean }>(
    sql`select (select count(*) from ${briefs} where ${briefs.projectId} in (${owned})) <> (select count(*) from (select 1 from ${briefs} where ${briefs.projectId} in (${owned}) for update skip locked) as free) as held`,
  );
  if (sending?.held !== false) return false;
  await tx
    .delete(providerCleanup)
    .where(inArray(providerCleanup.projectId, owned));
  await tx
    .delete(destinationRemovalEvidence)
    .where(inArray(destinationRemovalEvidence.projectId, owned));
  await tx
    .delete(destinationAbandonments)
    .where(inArray(destinationAbandonments.projectId, owned));
  await tx
    .delete(destinationRequests)
    .where(inArray(destinationRequests.projectId, owned));
  await tx.delete(oauthIntents).where(inArray(oauthIntents.projectId, owned));
  await tx
    .delete(destinationConnections)
    .where(inArray(destinationConnections.projectId, owned));
  await tx.delete(projects).where(scope);
  return true;
}
