import { and, eq, isNull } from 'drizzle-orm';

import { ACCOUNT_LINK_MS, PASSWORD_RESET_PURPOSE } from '../constants.ts';
import { accountTokens, securityEvents } from '../db/schema.ts';
import type { DbTransaction, MintResetGrantRequest } from '../types.ts';
import { accountDigest } from './accountDigest.ts';
import { accountTokenValue } from './accountTokenValue.ts';

export async function mintResetGrant(
  tx: DbTransaction,
  grant: MintResetGrantRequest,
): Promise<string> {
  const { userId, actorUserId, now } = grant;
  await tx
    .update(accountTokens)
    .set({ revokedAt: now })
    .where(
      and(
        eq(accountTokens.userId, userId),
        eq(accountTokens.purpose, PASSWORD_RESET_PURPOSE),
        isNull(accountTokens.consumedAt),
        isNull(accountTokens.revokedAt),
      ),
    );
  const token = accountTokenValue();
  await tx.insert(accountTokens).values({
    purpose: PASSWORD_RESET_PURPOSE,
    userId,
    tokenDigest: accountDigest(token),
    createdAt: now,
    expiresAt: new Date(now.getTime() + ACCOUNT_LINK_MS),
  });
  await tx.insert(securityEvents).values({
    at: now,
    actorUserId,
    operation: 'account.reset-issued',
    result: 'ok',
    targetType: 'user',
    targetId: userId,
  });
  return token;
}
