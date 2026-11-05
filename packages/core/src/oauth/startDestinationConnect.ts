import { randomBytes, randomUUID } from 'node:crypto';

import { and, count, eq, gt, isNull, sql } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import {
  OAUTH_AUTHORIZE_MS,
  OAUTH_INTENT_LOCK_PREFIX,
  OAUTH_INTENT_PAYLOAD_VERSION,
  OAUTH_PENDING_MAX,
  OAUTH_STATE_BYTES,
  OAUTH_VERIFIER_BYTES,
} from '../constants.ts';
import { oauthApplications, oauthIntents, projects } from '../db/schema.ts';
import type {
  ConnectStartOutcome,
  Db,
  DbTransaction,
  EnvSource,
  OAuthProvider,
} from '../types.ts';
import { authorizationUrl } from './authorizationUrl.ts';
import { oauthStateDigest } from './oauthStateDigest.ts';
import { openOAuthApplication } from './openOAuthApplication.ts';
import { sealOAuthIntent } from './sealOAuthIntent.ts';

export async function startDestinationConnect(
  db: Db,
  env: EnvSource,
  request: {
    provider: OAuthProvider;
    projectId: string;
    actorId: string;
    sessionId: string;
    redirectUri: string;
    now: Date;
    authorize: (tx: DbTransaction, workspaceId: string) => Promise<boolean>;
  },
): Promise<ConnectStartOutcome> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return { status: 'no-key' };
  return db.transaction(async (tx): Promise<ConnectStartOutcome> => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${OAUTH_INTENT_LOCK_PREFIX}${request.actorId}:${request.projectId}:${request.provider}`}, 0))`,
    );
    const [project] = await tx
      .select({ workspaceId: projects.workspaceId })
      .from(projects)
      .where(
        and(eq(projects.id, request.projectId), isNull(projects.deletedAt)),
      )
      .for('share');
    if (
      project === undefined ||
      !(await request.authorize(tx, project.workspaceId))
    )
      return { status: 'refused' };
    const [app] = await tx
      .select()
      .from(oauthApplications)
      .where(
        and(
          eq(oauthApplications.provider, request.provider),
          eq(oauthApplications.isCurrent, true),
          eq(oauthApplications.enabled, true),
        ),
      );
    const secrets = app === undefined ? null : openOAuthApplication(app, key);
    if (app === undefined || secrets === null) return { status: 'unavailable' };
    const [pending] = await tx
      .select({ total: count() })
      .from(oauthIntents)
      .innerJoin(
        oauthApplications,
        eq(oauthApplications.id, oauthIntents.applicationId),
      )
      .where(
        and(
          eq(oauthIntents.actorId, request.actorId),
          eq(oauthIntents.projectId, request.projectId),
          eq(oauthApplications.provider, request.provider),
          eq(oauthIntents.state, 'pending'),
          gt(oauthIntents.expiresAt, request.now),
        ),
      );
    if ((pending?.total ?? 0) >= OAUTH_PENDING_MAX) return { status: 'busy' };
    const id = randomUUID();
    const state = randomBytes(OAUTH_STATE_BYTES).toString('base64url');
    const verifier =
      request.provider === 'linear'
        ? randomBytes(OAUTH_VERIFIER_BYTES).toString('base64url')
        : null;
    await tx.insert(oauthIntents).values({
      id,
      stateDigest: oauthStateDigest(state),
      applicationId: app.id,
      applicationRevision: app.revision,
      actorId: request.actorId,
      sessionId: request.sessionId,
      projectId: request.projectId,
      routeId: randomUUID(),
      redirectUri: request.redirectUri,
      payload: sealOAuthIntent(
        { version: OAUTH_INTENT_PAYLOAD_VERSION, verifier, staged: null },
        key,
        id,
        request.projectId,
      ),
      expiresAt: new Date(request.now.getTime() + OAUTH_AUTHORIZE_MS),
      createdAt: request.now,
      updatedAt: request.now,
    });
    return {
      status: 'started',
      url: authorizationUrl(request.provider, {
        clientId: secrets.clientId,
        redirectUri: request.redirectUri,
        state,
        verifier,
      }),
    };
  });
}
