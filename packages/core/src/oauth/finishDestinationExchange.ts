import { and, eq } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import {
  OAUTH_INTENT_PAYLOAD_VERSION,
  OAUTH_RETAINED_GRANT_MS,
  OAUTH_STAGED_MS,
} from '../constants.ts';
import { oauthApplications, oauthIntents } from '../db/schema.ts';
import type {
  ConnectExchangeResult,
  Db,
  EnvSource,
  StagedConnection,
} from '../types.ts';
import { cleanupPayload } from './cleanupPayload.ts';
import { cleanupTarget } from './cleanupTarget.ts';
import { openOAuthIntent } from './openOAuthIntent.ts';
import { recordProviderCleanup } from './recordProviderCleanup.ts';
import { sealOAuthIntent } from './sealOAuthIntent.ts';

export async function finishDestinationExchange(
  db: Db,
  env: EnvSource,
  request: {
    intentId: string;
    executionToken: string;
    result: ConnectExchangeResult;
    now: Date;
  },
): Promise<'staged' | 'failed' | 'uncertain' | 'lost'> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 'lost';
  return db.transaction(async (tx) => {
    const [intent] = await tx
      .select()
      .from(oauthIntents)
      .where(
        and(
          eq(oauthIntents.id, request.intentId),
          eq(oauthIntents.state, 'exchanging'),
          eq(oauthIntents.executionToken, request.executionToken),
        ),
      )
      .for('update');
    if (intent === undefined) return 'lost';
    const [application] = await tx
      .select({ provider: oauthApplications.provider })
      .from(oauthApplications)
      .where(eq(oauthApplications.id, intent.applicationId));
    if (application === undefined) return 'lost';
    const { provider } = application;
    const { result, now } = request;
    const cleanup = (staged: StagedConnection | null) =>
      recordProviderCleanup(tx, key, {
        provider,
        applicationId: intent.applicationId,
        projectId: intent.projectId,
        sourceKind: 'intent',
        sourceId: intent.id,
        sourceGeneration: 1,
        payload: staged === null ? null : cleanupPayload(staged),
        target: staged === null ? null : cleanupTarget(staged),
        now,
      });
    const uncertain = async (known: StagedConnection | null) => {
      if (provider !== 'linear') await cleanup(known);
      const retained = provider === 'linear' && known !== null;
      await tx
        .update(oauthIntents)
        .set({
          state: 'uncertain',
          ...(retained
            ? {
                payload: sealOAuthIntent(
                  {
                    version: OAUTH_INTENT_PAYLOAD_VERSION,
                    verifier: null,
                    staged: known,
                  },
                  key,
                  intent.id,
                  intent.projectId,
                ),
                grantDisposeAfter: new Date(
                  now.getTime() + OAUTH_RETAINED_GRANT_MS,
                ),
              }
            : {}),
          updatedAt: now,
        })
        .where(eq(oauthIntents.id, intent.id));
      return 'uncertain' as const;
    };
    if (result.kind === 'uncertain') return uncertain(null);
    if (result.kind === 'unstored') return uncertain(result.staged);
    if (result.kind === 'rejected') {
      await tx
        .update(oauthIntents)
        .set({ state: 'failed', executionToken: null, updatedAt: now })
        .where(eq(oauthIntents.id, intent.id));
      return 'failed';
    }
    const payload = openOAuthIntent(intent, key);
    if (payload === null) return uncertain(result.staged);
    await tx
      .update(oauthIntents)
      .set({
        state: 'staged',
        executionToken: null,
        payload: sealOAuthIntent(
          { ...payload, verifier: null, staged: result.staged },
          key,
          intent.id,
          intent.projectId,
        ),
        stagedExpiresAt: new Date(now.getTime() + OAUTH_STAGED_MS),
        updatedAt: now,
      })
      .where(eq(oauthIntents.id, intent.id));
    return 'staged';
  });
}
