import { and, eq, or, sql } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';

import {
  DESTINATION_CONNECTION_LOCK_PREFIX,
  DESTINATION_CREDENTIALS_PURPOSE,
  DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE,
  LINEAR_PAYLOAD_VERSION,
  LINEAR_PREVIOUS_CREDENTIALS_MS,
  LINEAR_REFRESH_SKEW_MS,
  MILLISECONDS_PER_SECOND,
} from '../constants.ts';
import { destinationCredentialsContext } from '../crypto/destinationCredentialsContext.ts';
import { encryptBound } from '../crypto/encryptBound.ts';
import { destinationConnections, oauthApplications } from '../db/schema.ts';
import type {
  DbTransaction,
  LinearAccessRequest,
  LinearAccessResult,
  LinearClaim,
  LinearCredentials,
  LinearPreviousCredentials,
  LinearRefreshOutcome,
  LinearUnavailableReason,
} from '../types.ts';
import { openOAuthApplication } from './openOAuthApplication.ts';
import { recordLateRefresh } from './recordLateRefresh.ts';

export async function commitLinearRefresh(
  tx: DbTransaction,
  key: string,
  request: LinearAccessRequest,
  claim: LinearClaim,
  outcome: LinearRefreshOutcome,
  started: Date,
): Promise<LinearAccessResult> {
  const unavailable = (reason: LinearUnavailableReason) => ({
    status: 'unavailable' as const,
    reason,
  });
  const { binding, owner } = claim;
  const seal = (purpose: string, payload: object) =>
    encryptBound(
      JSON.stringify(payload),
      key,
      destinationCredentialsContext(
        purpose,
        binding.workspaceId,
        binding.projectId,
        binding.connectionId,
        binding.generation,
      ),
    );
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${DESTINATION_CONNECTION_LOCK_PREFIX + binding.connectionId}, 0))`,
  );
  const now = request.now();
  const settled = {
    refreshState: 'idle' as const,
    refreshToken: null,
    refreshStartedAt: null,
    refreshClaimRevision: null,
    revision: sql`${destinationConnections.revision} + 1`,
    updatedAt: now,
  };
  let accessExpiresAt: Date | null = null;
  let values: PgUpdateSetSource<typeof destinationConnections> = settled;
  if (outcome.kind === 'granted') {
    accessExpiresAt = new Date(
      started.getTime() + outcome.expiresInSeconds * MILLISECONDS_PER_SECOND,
    );
    const current: LinearCredentials = {
      version: LINEAR_PAYLOAD_VERSION,
      accessToken: outcome.accessToken,
      refreshToken: outcome.refreshToken,
      scopes: outcome.scopes,
    };
    const previous: LinearPreviousCredentials = {
      ...claim.current,
      accessExpiresAt: claim.currentExpiresAt.toISOString(),
    };
    values = {
      ...settled,
      credentials: seal(DESTINATION_CREDENTIALS_PURPOSE, current),
      accessExpiresAt,
      previousCredentials: seal(
        DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE,
        previous,
      ),
      previousCredentialsExpiresAt: new Date(
        now.getTime() + LINEAR_PREVIOUS_CREDENTIALS_MS,
      ),
    };
  } else if (outcome.kind === 'grant-rejected') {
    values = { ...settled, state: 'needs-reconnect' };
  } else if (outcome.kind === 'uncertain') {
    values = {
      refreshState: 'uncertain',
      revision: sql`${destinationConnections.revision} + 1`,
      updatedAt: now,
    };
  }
  const [updated] = await tx
    .update(destinationConnections)
    .set(values)
    .where(
      and(
        eq(destinationConnections.id, binding.connectionId),
        eq(destinationConnections.state, 'active'),
        eq(destinationConnections.generation, binding.generation),
        or(
          eq(destinationConnections.revision, binding.revision),
          and(
            eq(destinationConnections.revision, binding.revision + 1),
            eq(
              destinationConnections.admissionClosedRevision,
              binding.revision + 1,
            ),
          ),
        ),
        eq(destinationConnections.applicationId, binding.applicationId),
        eq(destinationConnections.refreshState, 'running'),
        eq(destinationConnections.refreshToken, owner),
      ),
    )
    .returning({
      revision: destinationConnections.revision,
      admissionClosedAt: destinationConnections.admissionClosedAt,
    });
  if (updated === undefined)
    return unavailable(
      (await recordLateRefresh(tx, key, claim, outcome, started))
        ? 'abandoned'
        : 'lost',
    );
  if (outcome.kind === 'client-rejected') {
    await tx
      .update(oauthApplications)
      .set({
        credentialErrorRevision: binding.applicationRevision,
        credentialErrorAt: now,
      })
      .where(
        and(
          eq(oauthApplications.id, binding.applicationId),
          eq(oauthApplications.revision, binding.applicationRevision),
        ),
      );
    return unavailable('app-attention');
  }
  if (outcome.kind === 'grant-rejected') return unavailable('reconnect');
  if (outcome.kind === 'retry') return unavailable('retry');
  if (outcome.kind !== 'granted' || accessExpiresAt === null)
    return unavailable('refresh-uncertain');
  if (updated.admissionClosedAt !== null)
    return unavailable('admission-closed');
  const [app] = await tx
    .select()
    .from(oauthApplications)
    .where(eq(oauthApplications.id, binding.applicationId));
  if (app?.enabled !== true) return unavailable('paused-app');
  if (
    app.credentialErrorRevision === app.revision ||
    openOAuthApplication(app, key) === null
  )
    return unavailable('app-attention');
  if (!(await request.authorize(tx))) return unavailable('scope');
  if (accessExpiresAt.getTime() <= now.getTime() + LINEAR_REFRESH_SKEW_MS)
    return unavailable('short-lifetime');
  return {
    status: 'ready',
    authorization: `Bearer ${outcome.accessToken}`,
    expiresAt: accessExpiresAt,
    binding: {
      ...binding,
      revision: updated.revision,
      applicationRevision: app.revision,
    },
  };
}
