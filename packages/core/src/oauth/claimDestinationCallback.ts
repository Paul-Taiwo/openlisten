import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { DISCORD_ISSUER } from '../constants.ts';
import { oauthApplications, oauthIntents, projects } from '../db/schema.ts';
import type {
  ConnectClaimOutcome,
  Db,
  DbTransaction,
  EnvSource,
  OAuthIntentState,
  OAuthProvider,
} from '../types.ts';
import { oauthStateDigest } from './oauthStateDigest.ts';
import { openOAuthApplication } from './openOAuthApplication.ts';
import { openOAuthIntent } from './openOAuthIntent.ts';

export async function claimDestinationCallback(
  db: Db,
  env: EnvSource,
  request: {
    provider: OAuthProvider;
    state: string;
    actorId: string;
    sessionId: string;
    issuer: string | null;
    redirectUri: string;
    selectedWorkspaceId: string;
    denied: boolean;
    now: Date;
    authorize: (tx: DbTransaction, workspaceId: string) => Promise<boolean>;
  },
): Promise<ConnectClaimOutcome> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return { status: 'refused' };
  return db.transaction(async (tx): Promise<ConnectClaimOutcome> => {
    const [row] = await tx
      .select({
        intent: oauthIntents,
        app: oauthApplications,
        workspaceId: projects.workspaceId,
      })
      .from(oauthIntents)
      .innerJoin(
        oauthApplications,
        eq(oauthApplications.id, oauthIntents.applicationId),
      )
      .innerJoin(projects, eq(projects.id, oauthIntents.projectId))
      .where(eq(oauthIntents.stateDigest, oauthStateDigest(request.state)))
      .for('update', { of: oauthIntents });
    if (
      row?.intent.state !== 'pending' ||
      row.app.provider !== request.provider ||
      row.intent.actorId !== request.actorId ||
      row.intent.sessionId !== request.sessionId
    )
      return { status: 'refused' };
    const { intent, app, workspaceId } = row;
    const settle = async (state: OAuthIntentState) => {
      await tx
        .update(oauthIntents)
        .set({ state, updatedAt: request.now })
        .where(eq(oauthIntents.id, intent.id));
    };
    if (intent.expiresAt <= request.now) {
      await settle('expired');
      return { status: 'expired' };
    }
    if (request.provider === 'discord' && request.issuer !== DISCORD_ISSUER) {
      await settle('failed');
      return { status: 'failed' };
    }
    if (
      intent.redirectUri !== request.redirectUri ||
      workspaceId !== request.selectedWorkspaceId ||
      !(await request.authorize(tx, workspaceId))
    ) {
      await settle('failed');
      return { status: 'refused' };
    }
    if (request.denied) {
      await settle('cancelled');
      return { status: 'denied', projectId: intent.projectId };
    }
    const secrets = openOAuthApplication(app, key);
    const payload = openOAuthIntent(intent, key);
    if (
      !app.enabled ||
      !app.isCurrent ||
      app.revision !== intent.applicationRevision ||
      secrets === null ||
      payload === null
    ) {
      await settle('failed');
      return { status: 'failed' };
    }
    const executionToken = randomUUID();
    await tx
      .update(oauthIntents)
      .set({ state: 'exchanging', executionToken, updatedAt: request.now })
      .where(eq(oauthIntents.id, intent.id));
    return {
      status: 'claimed',
      claim: {
        intentId: intent.id,
        projectId: intent.projectId,
        workspaceId,
        provider: app.provider,
        executionToken,
        redirectUri: intent.redirectUri,
        clientId: secrets.clientId,
        clientSecret: secrets.clientSecret,
        verifier: payload.verifier,
      },
    };
  });
}
