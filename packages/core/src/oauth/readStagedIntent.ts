import { and, eq, gt } from 'drizzle-orm';

import { oauthApplications, oauthIntents } from '../db/schema.ts';
import type {
  DbTransaction,
  StagedConnection,
  StagedIntentRequest,
} from '../types.ts';
import { openOAuthApplication } from './openOAuthApplication.ts';
import { openOAuthIntent } from './openOAuthIntent.ts';

export async function readStagedIntent(
  tx: DbTransaction,
  key: string,
  request: StagedIntentRequest,
): Promise<
  | {
      status: 'ok';
      intent: typeof oauthIntents.$inferSelect;
      app: typeof oauthApplications.$inferSelect;
      staged: StagedConnection;
    }
  | { status: 'missing' | 'unavailable' | 'changed' }
> {
  const [row] = await tx
    .select({ intent: oauthIntents, app: oauthApplications })
    .from(oauthIntents)
    .innerJoin(
      oauthApplications,
      eq(oauthApplications.id, oauthIntents.applicationId),
    )
    .where(
      and(
        eq(oauthIntents.id, request.intentId),
        eq(oauthIntents.projectId, request.projectId),
        eq(oauthIntents.actorId, request.actorId),
        eq(oauthIntents.sessionId, request.sessionId),
        eq(oauthIntents.state, 'staged'),
        gt(oauthIntents.stagedExpiresAt, request.now),
      ),
    )
    .for('update', { of: [oauthIntents, oauthApplications] });
  if (row === undefined) return { status: 'missing' };
  const { intent, app } = row;
  if (
    !app.enabled ||
    !app.isCurrent ||
    app.credentialErrorRevision === app.revision ||
    openOAuthApplication(app, key) === null ||
    app.revision !== intent.applicationRevision
  )
    return { status: 'unavailable' };
  if (
    request.selectedWorkspaceId !== request.workspaceId ||
    request.redirectUriFor(app.provider) !== intent.redirectUri
  )
    return { status: 'changed' };
  const staged = openOAuthIntent(intent, key)?.staged ?? null;
  if (staged === null) return { status: 'missing' };
  return { status: 'ok', intent, app, staged };
}
