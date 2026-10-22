import { randomUUID } from 'node:crypto';

import { and, eq, max, sql } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import {
  OAUTH_APPLICATION_LOCK_PREFIX,
  OAUTH_APPLICATION_SAVED,
  OAUTH_APPLICATION_TARGET,
} from '../constants.ts';
import { encryptBound } from '../crypto/encryptBound.ts';
import { oauthApplicationContext } from '../crypto/oauthApplicationContext.ts';
import { oauthApplications, securityEvents } from '../db/schema.ts';
import type {
  Db,
  DbTransaction,
  EnvSource,
  OAuthApplicationChange,
  OAuthApplicationOutcome,
} from '../types.ts';
import { openOAuthApplication } from './openOAuthApplication.ts';

export async function saveOAuthApplication(
  db: Db,
  env: EnvSource,
  change: OAuthApplicationChange,
  options: {
    acknowledged: boolean;
    actorUserId: string;
    now: Date;
    authorize: (tx: DbTransaction) => Promise<boolean>;
  },
): Promise<OAuthApplicationOutcome> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 'no-key';
  const { provider } = change;
  return db.transaction(async (tx): Promise<OAuthApplicationOutcome> => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${OAUTH_APPLICATION_LOCK_PREFIX + provider}, 0))`,
    );
    const [current] = await tx
      .select()
      .from(oauthApplications)
      .where(
        and(
          eq(oauthApplications.provider, provider),
          eq(oauthApplications.isCurrent, true),
        ),
      )
      .for('update');
    if (
      (current?.id ?? null) !== change.applicationId ||
      (current?.revision ?? null) !== change.revision
    )
      return 'conflict';
    const saved =
      current === undefined ? null : openOAuthApplication(current, key);
    if (current !== undefined && saved === null && change.clientId === null)
      return 'unreadable';
    const replacing =
      current === undefined ||
      (change.clientId !== null && change.clientId !== saved?.clientId);
    const clientId = change.clientId ?? saved?.clientId ?? null;
    const clientSecret =
      change.clientSecret ?? (replacing ? null : (saved?.clientSecret ?? null));
    if (clientId === null || clientSecret === null) return 'incomplete';
    if (
      current !== undefined &&
      !replacing &&
      change.clientSecret === null &&
      change.enabled === current.enabled
    )
      return 'ok';
    if (current !== undefined && replacing && !options.acknowledged)
      return 'confirm';
    if (!(await options.authorize(tx))) return 'password';
    const secrets = { clientId, clientSecret };
    let targetId: string;
    if (replacing) {
      if (current !== undefined)
        await tx
          .update(oauthApplications)
          .set({ isCurrent: false, updatedAt: options.now })
          .where(eq(oauthApplications.id, current.id));
      const [latest] = await tx
        .select({ generation: max(oauthApplications.generation) })
        .from(oauthApplications)
        .where(eq(oauthApplications.provider, provider));
      targetId = randomUUID();
      await tx.insert(oauthApplications).values({
        id: targetId,
        provider,
        generation: (latest?.generation ?? 0) + 1,
        enabled: change.enabled,
        secrets: encryptBound(
          JSON.stringify(secrets),
          key,
          oauthApplicationContext(provider, targetId),
        ),
        createdAt: options.now,
        updatedAt: options.now,
      });
    } else {
      targetId = current.id;
      const flagged =
        change.clientSecret === null &&
        current.credentialErrorRevision === current.revision;
      await tx
        .update(oauthApplications)
        .set({
          revision: current.revision + 1,
          enabled: change.enabled,
          credentialErrorRevision: flagged ? current.revision + 1 : null,
          credentialErrorAt: flagged ? current.credentialErrorAt : null,
          secrets: encryptBound(
            JSON.stringify(secrets),
            key,
            oauthApplicationContext(provider, targetId),
          ),
          updatedAt: options.now,
        })
        .where(eq(oauthApplications.id, current.id));
    }
    await tx.insert(securityEvents).values({
      at: options.now,
      actorUserId: options.actorUserId,
      operation: OAUTH_APPLICATION_SAVED,
      result: 'ok',
      targetType: OAUTH_APPLICATION_TARGET,
      targetId,
    });
    return 'ok';
  });
}
