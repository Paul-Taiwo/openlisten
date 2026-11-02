import { eq, sql } from 'drizzle-orm';

import {
  LINEAR_PAYLOAD_VERSION,
  MILLISECONDS_PER_SECOND,
} from '../constants.ts';
import { abandonedCredentialsContext } from '../crypto/abandonedCredentialsContext.ts';
import { encryptBound } from '../crypto/encryptBound.ts';
import { destinationAbandonments } from '../db/schema.ts';
import type {
  DbTransaction,
  LinearClaim,
  LinearPreviousCredentials,
  LinearRefreshOutcome,
} from '../types.ts';

export async function recordLateRefresh(
  tx: DbTransaction,
  key: string,
  claim: LinearClaim,
  outcome: LinearRefreshOutcome,
  started: Date,
): Promise<boolean> {
  const { binding, owner } = claim;
  const [evidence] = await tx
    .select()
    .from(destinationAbandonments)
    .where(eq(destinationAbandonments.connectionId, binding.connectionId))
    .for('update');
  if (
    evidence?.refreshOwner !== owner ||
    evidence.generation !== binding.generation ||
    evidence.refreshClaimRevision !== binding.revision ||
    evidence.applicationId !== binding.applicationId ||
    evidence.lateRefreshOutcome !== null
  )
    return false;
  const [clock] = await tx.execute<{ now: number }>(
    sql`select (extract(epoch from clock_timestamp()) * 1000)::float8 as now`,
  );
  if (clock === undefined) return false;
  const now = new Date(clock.now);
  const retained =
    evidence.credentialsDisposedAt === null &&
    now < evidence.credentialsDisposeAfter;
  const seal = (
    role: 'late-current' | 'late-previous',
    payload: LinearPreviousCredentials,
  ) =>
    encryptBound(
      JSON.stringify(payload),
      key,
      abandonedCredentialsContext(
        role,
        binding.workspaceId,
        binding.projectId,
        binding.connectionId,
        binding.generation,
      ),
    );
  await tx
    .update(destinationAbandonments)
    .set({
      lateRefreshOutcome: outcome.kind,
      lateRefreshAt: now,
      ...(outcome.kind === 'granted' && retained
        ? {
            lateCurrent: seal('late-current', {
              version: LINEAR_PAYLOAD_VERSION,
              accessToken: outcome.accessToken,
              refreshToken: outcome.refreshToken,
              scopes: outcome.scopes,
              accessExpiresAt: new Date(
                started.getTime() +
                  outcome.expiresInSeconds * MILLISECONDS_PER_SECOND,
              ).toISOString(),
            }),
            latePrevious: seal('late-previous', {
              ...claim.current,
              accessExpiresAt: claim.currentExpiresAt.toISOString(),
            }),
          }
        : {}),
    })
    .where(eq(destinationAbandonments.id, evidence.id));
  return true;
}
