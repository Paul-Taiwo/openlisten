import { eq } from 'drizzle-orm';

import { OAUTH_INTENT_PAYLOAD_VERSION } from '../constants.ts';
import { oauthIntents } from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';
import { cleanupPayload } from './cleanupPayload.ts';
import { cleanupTarget } from './cleanupTarget.ts';
import { openOAuthIntent } from './openOAuthIntent.ts';
import { recordProviderCleanup } from './recordProviderCleanup.ts';
import { sealOAuthIntent } from './sealOAuthIntent.ts';

export async function disposeOAuthIntent(
  tx: DbTransaction,
  key: string,
  intent: typeof oauthIntents.$inferSelect,
  state: 'cancelled' | 'expired',
  now: Date,
): Promise<boolean> {
  if (intent.state !== 'staged') {
    await tx
      .update(oauthIntents)
      .set({ state, updatedAt: now })
      .where(eq(oauthIntents.id, intent.id));
    return true;
  }
  const staged = openOAuthIntent(intent, key)?.staged ?? null;
  if (staged === null) {
    await tx
      .update(oauthIntents)
      .set({ state: 'failed', updatedAt: now })
      .where(eq(oauthIntents.id, intent.id));
    return false;
  }
  await recordProviderCleanup(tx, key, {
    provider: staged.provider,
    applicationId: intent.applicationId,
    projectId: intent.projectId,
    sourceKind: 'intent',
    sourceId: intent.id,
    sourceGeneration: 1,
    payload: cleanupPayload(staged),
    target: cleanupTarget(staged),
    now,
  });
  await tx
    .update(oauthIntents)
    .set({
      state,
      payload: sealOAuthIntent(
        { version: OAUTH_INTENT_PAYLOAD_VERSION, verifier: null, staged: null },
        key,
        intent.id,
        intent.projectId,
      ),
      updatedAt: now,
    })
    .where(eq(oauthIntents.id, intent.id));
  return true;
}
