import { and, eq, inArray } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { oauthIntents, projects } from '../db/schema.ts';
import type { Db, DbTransaction, EnvSource } from '../types.ts';
import { disposeOAuthIntent } from './disposeOAuthIntent.ts';

export async function cancelDestinationConnect(
  db: Db,
  env: EnvSource,
  request: {
    intentId: string;
    projectId: string;
    actorId: string;
    sessionId: string;
    now: Date;
    authorize: (tx: DbTransaction, workspaceId: string) => Promise<boolean>;
  },
): Promise<'cancelled' | 'missing' | 'refused' | 'unreadable'> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 'unreadable';
  return db.transaction(async (tx) => {
    const [intent] = await tx
      .select()
      .from(oauthIntents)
      .where(
        and(
          eq(oauthIntents.id, request.intentId),
          eq(oauthIntents.projectId, request.projectId),
          eq(oauthIntents.actorId, request.actorId),
          eq(oauthIntents.sessionId, request.sessionId),
          inArray(oauthIntents.state, ['pending', 'staged']),
        ),
      )
      .for('update');
    if (intent === undefined) return 'missing';
    const [project] = await tx
      .select({ workspaceId: projects.workspaceId })
      .from(projects)
      .where(eq(projects.id, intent.projectId));
    if (
      project === undefined ||
      !(await request.authorize(tx, project.workspaceId))
    )
      return 'refused';
    return (await disposeOAuthIntent(tx, key, intent, 'cancelled', request.now))
      ? 'cancelled'
      : 'unreadable';
  });
}
