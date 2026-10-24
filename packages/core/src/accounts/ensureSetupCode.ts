import { and, eq, inArray, isNull, lte } from 'drizzle-orm';

import {
  CLAIM_TOKEN_PURPOSES,
  SETTINGS_ROW_ID,
  SETUP_CODE_MS,
  SETUP_SECRET_KEYS,
  SETUP_SECRET_MS,
} from '../constants.ts';
import { accountTokens, instanceState } from '../db/schema.ts';
import {
  opaqueTokenSchema,
  setupEnvSchema,
  setupSecretVersionSchema,
} from '../schemas.ts';
import type { Db, EnvSource, SetupNotice } from '../types.ts';
import { accountDigest } from './accountDigest.ts';
import { accountTokenValue } from './accountTokenValue.ts';
import { lockBootstrap } from './lockBootstrap.ts';

function notice(
  kind: SetupNotice['kind'],
  details: Partial<Omit<SetupNotice, 'kind'>> = {},
): SetupNotice {
  return {
    kind,
    code: null,
    issuedAt: null,
    expiresAt: null,
    keys: [],
    ...details,
  };
}

export async function ensureSetupCode(
  db: Db,
  env: EnvSource,
  now: Date,
): Promise<SetupNotice | null> {
  return db.transaction(async (tx) => {
    const state = await lockBootstrap(tx);
    const setup = setupEnvSchema.parse(env);
    if (state.bootstrapCompletedAt !== null) {
      const keys = SETUP_SECRET_KEYS.filter((key) => setup[key] !== undefined);
      return keys.length === 0 ? null : notice('complete', { keys });
    }

    let secret: { digest: string; version: number } | null = null;
    if (setup.SETUP_SECRET !== undefined) {
      const value = opaqueTokenSchema.safeParse(setup.SETUP_SECRET);
      if (!value.success) return notice('invalidSecret');
      const version = setupSecretVersionSchema.safeParse(
        setup.SETUP_SECRET_VERSION ?? '1',
      );
      if (!version.success) return notice('invalidVersion');
      secret = { digest: accountDigest(value.data), version: version.data };
    }

    const unsettled = and(
      inArray(accountTokens.purpose, CLAIM_TOKEN_PURPOSES),
      isNull(accountTokens.consumedAt),
      isNull(accountTokens.revokedAt),
    );
    const [claim] = await tx.select().from(accountTokens).where(unsettled);
    const live = claim !== undefined && claim.expiresAt > now ? claim : null;
    const insert = async (tokenDigest: string, lifetimeMs: number) => {
      await tx
        .update(accountTokens)
        .set({ revokedAt: now })
        .where(and(unsettled, lte(accountTokens.expiresAt, now)));
      const expiresAt = new Date(now.getTime() + lifetimeMs);
      await tx.insert(accountTokens).values({
        purpose: 'bootstrap',
        tokenDigest,
        createdAt: now,
        expiresAt,
      });
      return expiresAt;
    };
    const history = async (tokenDigest: string) => {
      const [row] = await tx
        .select()
        .from(accountTokens)
        .where(eq(accountTokens.tokenDigest, tokenDigest));
      return row;
    };
    const configure = (accepted: { digest: string; version: number }) =>
      tx
        .update(instanceState)
        .set({
          setupSecretVersion: accepted.version,
          setupSecretDigest: accepted.digest,
        })
        .where(eq(instanceState.id, SETTINGS_ROW_ID));

    if (state.setupSecretVersion === null) {
      if (secret === null) {
        if (live !== null)
          return notice('live', {
            issuedAt: live.createdAt,
            expiresAt: live.expiresAt,
          });
        const code = accountTokenValue();
        const expiresAt = await insert(accountDigest(code), SETUP_CODE_MS);
        return notice('issued', { code, expiresAt });
      }
      if ((await history(secret.digest)) !== undefined) return notice('reused');
      await configure(secret);
      if (live !== null)
        return notice('deferred', { expiresAt: live.expiresAt });
      return notice('waiting', {
        expiresAt: await insert(secret.digest, SETUP_SECRET_MS),
      });
    }

    if (secret === null) return notice('missing');
    if (secret.version < state.setupSecretVersion) return notice('stale');
    if (secret.version === state.setupSecretVersion) {
      if (secret.digest !== state.setupSecretDigest) return notice('conflict');
      const row = await history(secret.digest);
      if (row !== undefined) {
        if (row.consumedAt !== null || row.revokedAt !== null)
          return notice('used');
        if (row.expiresAt <= now) return notice('expired');
        return notice('waiting', { expiresAt: row.expiresAt });
      }
      if (live !== null)
        return notice('deferred', { expiresAt: live.expiresAt });
      return notice('waiting', {
        expiresAt: await insert(secret.digest, SETUP_SECRET_MS),
      });
    }

    if ((await history(secret.digest)) !== undefined) return notice('reused');
    await tx.update(accountTokens).set({ revokedAt: now }).where(unsettled);
    await configure(secret);
    return notice('waiting', {
      expiresAt: await insert(secret.digest, SETUP_SECRET_MS),
    });
  });
}
