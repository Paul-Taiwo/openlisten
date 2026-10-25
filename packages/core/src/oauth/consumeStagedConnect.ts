import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';

import {
  DESTINATION_CONNECTED,
  DESTINATION_CREDENTIALS_PURPOSE,
  DESTINATION_TARGET,
  LINEAR_PAYLOAD_VERSION,
  LINEAR_TEAM_SELECTION_MAX_AGE_MS,
  OAUTH_INTENT_PAYLOAD_VERSION,
} from '../constants.ts';
import { destinationCredentialsContext } from '../crypto/destinationCredentialsContext.ts';
import { destinationDetailsContext } from '../crypto/destinationDetailsContext.ts';
import { encryptBound } from '../crypto/encryptBound.ts';
import {
  destinationConnections,
  oauthIntents,
  securityEvents,
} from '../db/schema.ts';
import type {
  ConnectedOutput,
  ConnectionDetails,
  DbTransaction,
  LinearCredentials,
  OAuthProvider,
  StagedIntentRequest,
} from '../types.ts';
import { readStagedIntent } from './readStagedIntent.ts';
import { sealOAuthIntent } from './sealOAuthIntent.ts';

export async function consumeStagedConnect(
  tx: DbTransaction,
  key: string,
  request: StagedIntentRequest & {
    providers: readonly OAuthProvider[];
    teamId: string | null;
    authorize: (tx: DbTransaction) => Promise<boolean>;
  },
): Promise<
  | {
      status: 'consumed';
      connectionId: string;
      routeId: string;
      output: ConnectedOutput;
    }
  | {
      status:
        | 'missing'
        | 'unavailable'
        | 'unsupported'
        | 'changed'
        | 'stale'
        | 'expired'
        | 'refused';
    }
> {
  const admitted = await readStagedIntent(tx, key, request);
  if (admitted.status !== 'ok') return admitted;
  if (!(await request.authorize(tx))) return { status: 'refused' };
  const { intent, app, staged } = admitted;
  if (!request.providers.includes(staged.provider))
    return { status: 'unsupported' };
  const connectionId = randomUUID();
  let details: ConnectionDetails;
  let output: ConnectedOutput;
  let linear: { credentials: string; accessExpiresAt: Date } | null = null;
  if (staged.provider === 'linear') {
    if (new Date(staged.accessExpiresAt) <= request.now)
      return { status: 'expired' };
    const { teams } = staged;
    if (
      teams === null ||
      new Date(teams.loadedAt).getTime() + LINEAR_TEAM_SELECTION_MAX_AGE_MS <=
        request.now.getTime()
    )
      return { status: 'stale' };
    const team = teams.teams.find(({ id }) => id === request.teamId);
    if (team === undefined) return { status: 'changed' };
    details = {
      version: LINEAR_PAYLOAD_VERSION,
      provider: 'linear',
      organizationId: teams.organizationId,
      organizationName: teams.organizationName,
      teamId: team.id,
      teamName: team.name,
    };
    output = { kind: 'linear', teamId: team.id, connectionId };
    const credentials: LinearCredentials = {
      version: LINEAR_PAYLOAD_VERSION,
      accessToken: staged.accessToken,
      refreshToken: staged.refreshToken,
      scopes: staged.scopes,
    };
    linear = {
      credentials: encryptBound(
        JSON.stringify(credentials),
        key,
        destinationCredentialsContext(
          DESTINATION_CREDENTIALS_PURPOSE,
          request.workspaceId,
          request.projectId,
          connectionId,
          1,
        ),
      ),
      accessExpiresAt: new Date(staged.accessExpiresAt),
    };
  } else if (staged.provider === 'slack') {
    details = {
      provider: 'slack',
      teamId: staged.teamId,
      teamName: staged.teamName,
      channelId: staged.channelId,
      channelName: staged.channelName,
      configurationUrl: staged.configurationUrl,
    };
    output = { kind: 'slack', webhookUrl: staged.webhookUrl };
  } else {
    details = {
      provider: 'discord',
      guildId: staged.guildId,
      channelId: staged.channelId,
      webhookId: staged.webhookId,
      name: staged.name,
    };
    output = { kind: 'discord', webhookUrl: staged.webhookUrl };
  }
  await tx.insert(destinationConnections).values({
    id: connectionId,
    projectId: request.projectId,
    provider: staged.provider,
    applicationId: app.id,
    details: encryptBound(
      JSON.stringify(details),
      key,
      destinationDetailsContext(
        request.workspaceId,
        request.projectId,
        staged.provider,
        connectionId,
      ),
    ),
    ...linear,
    createdAt: request.now,
    updatedAt: request.now,
  });
  await tx
    .update(oauthIntents)
    .set({
      state: 'activated',
      payload: sealOAuthIntent(
        { version: OAUTH_INTENT_PAYLOAD_VERSION, verifier: null, staged: null },
        key,
        intent.id,
        intent.projectId,
      ),
      updatedAt: request.now,
    })
    .where(eq(oauthIntents.id, intent.id));
  await tx.insert(securityEvents).values({
    at: request.now,
    actorUserId: request.actorId,
    workspaceId: request.workspaceId,
    operation: DESTINATION_CONNECTED,
    result: 'ok',
    targetType: DESTINATION_TARGET,
    targetId: intent.routeId,
  });
  return { status: 'consumed', connectionId, routeId: intent.routeId, output };
}
