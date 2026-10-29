import { and, eq, isNull } from 'drizzle-orm';

import {
  ACCOUNT_LINK_MS,
  RECOVERY_PURPOSE,
  SETTINGS_ROW_ID,
} from '../constants.ts';
import { accountTokens, adminState } from '../db/schema.ts';
import { recoveryEnvSchema, setupSecretVersionSchema } from '../schemas.ts';
import type { Db, EnvSource, RecoveryNotice } from '../types.ts';
import { accountDigest } from './accountDigest.ts';
import { accountTokenValue } from './accountTokenValue.ts';
import { lockBootstrap } from './lockBootstrap.ts';

export async function ensureRecoveryCode(
  db: Db,
  env: EnvSource,
  now: Date,
): Promise<RecoveryNotice | null> {
  const requested = recoveryEnvSchema.parse(env).RECOVERY_VERSION;
  if (requested === undefined) return null;
  const parsed = setupSecretVersionSchema.safeParse(requested);
  const notice = (
    kind: RecoveryNotice['kind'],
    details: Partial<Omit<RecoveryNotice, 'kind'>> = {},
  ): RecoveryNotice => ({
    kind,
    version: parsed.success ? parsed.data : null,
    code: null,
    expiresAt: null,
    ...details,
  });
  if (!parsed.success) return notice('invalidVersion');
  const version = parsed.data;
  return db.transaction(async (tx) => {
    const state = await lockBootstrap(tx);
    if (state.bootstrapCompletedAt === null) return notice('notReady');
    if (state.recoveryVersion >= version) return notice('used');
    await tx
      .update(adminState)
      .set({ recoveryVersion: version })
      .where(eq(adminState.id, SETTINGS_ROW_ID));
    await tx
      .update(accountTokens)
      .set({ revokedAt: now })
      .where(
        and(
          eq(accountTokens.purpose, RECOVERY_PURPOSE),
          isNull(accountTokens.consumedAt),
          isNull(accountTokens.revokedAt),
        ),
      );
    const code = accountTokenValue();
    const expiresAt = new Date(now.getTime() + ACCOUNT_LINK_MS);
    await tx.insert(accountTokens).values({
      purpose: RECOVERY_PURPOSE,
      tokenDigest: accountDigest(code),
      createdAt: now,
      expiresAt,
    });
    return notice('issued', { code, expiresAt });
  });
}
