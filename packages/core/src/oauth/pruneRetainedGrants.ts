import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import {
  CONNECT_GRANT_DISPOSED,
  DESTINATION_TARGET,
  OAUTH_INTENT_PAYLOAD_VERSION,
  RETAINED_GRANT_PRUNE_BATCH,
} from '../constants.ts';
import { oauthIntents, projects, securityEvents } from '../db/schema.ts';
import type { Db, EnvSource } from '../types.ts';
import { sealOAuthIntent } from './sealOAuthIntent.ts';

export async function pruneRetainedGrants(
  db: Db,
  env: EnvSource,
): Promise<number> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 0;
  return db.transaction(async (tx) => {
    const due = await tx
      .select({
        id: oauthIntents.id,
        projectId: oauthIntents.projectId,
        routeId: oauthIntents.routeId,
      })
      .from(oauthIntents)
      .where(
        and(
          eq(oauthIntents.state, 'uncertain'),
          lte(oauthIntents.grantDisposeAfter, sql`clock_timestamp()`),
        ),
      )
      .orderBy(asc(oauthIntents.grantDisposeAfter))
      .limit(RETAINED_GRANT_PRUNE_BATCH)
      .for('update', { skipLocked: true });
    for (const intent of due)
      await tx
        .update(oauthIntents)
        .set({
          payload: sealOAuthIntent(
            {
              version: OAUTH_INTENT_PAYLOAD_VERSION,
              verifier: null,
              staged: null,
            },
            key,
            intent.id,
            intent.projectId,
          ),
          grantDisposeAfter: null,
          updatedAt: sql`clock_timestamp()`,
        })
        .where(eq(oauthIntents.id, intent.id));
    if (due.length === 0) return 0;
    const owners = await tx
      .select({ id: projects.id, workspaceId: projects.workspaceId })
      .from(projects)
      .where(
        inArray(
          projects.id,
          due.map(({ projectId }) => projectId),
        ),
      );
    const workspaceOf = new Map(
      owners.map(({ id, workspaceId }) => [id, workspaceId]),
    );
    await tx.insert(securityEvents).values(
      due.map(({ routeId, projectId }) => ({
        at: sql`clock_timestamp()`,
        actorUserId: null,
        workspaceId: workspaceOf.get(projectId) ?? null,
        operation: CONNECT_GRANT_DISPOSED,
        result: 'ok',
        targetType: DESTINATION_TARGET,
        targetId: routeId,
      })),
    );
    return due.length;
  });
}
