import { and, asc, eq, lte, or } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { OAUTH_EXPIRY_BATCH } from '../constants.ts';
import { oauthIntents } from '../db/schema.ts';
import type { Db, EnvSource } from '../types.ts';
import { disposeOAuthIntent } from './disposeOAuthIntent.ts';

export async function expireDestinationIntents(
  db: Db,
  env: EnvSource,
  now: Date,
): Promise<number> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 0;
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(oauthIntents)
      .where(
        or(
          and(
            eq(oauthIntents.state, 'pending'),
            lte(oauthIntents.expiresAt, now),
          ),
          and(
            eq(oauthIntents.state, 'staged'),
            lte(oauthIntents.stagedExpiresAt, now),
          ),
        ),
      )
      .orderBy(asc(oauthIntents.id))
      .limit(OAUTH_EXPIRY_BATCH)
      .for('update', { skipLocked: true });
    let expired = 0;
    for (const intent of due)
      if (await disposeOAuthIntent(tx, key, intent, 'expired', now))
        expired += 1;
    return expired;
  });
}
