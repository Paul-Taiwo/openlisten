import { and, eq } from 'drizzle-orm';

import { PROVIDER_CLEANUP_BACKOFF_MS } from '../constants.ts';
import { providerCleanup } from '../db/schema.ts';
import type { CleanupFinish, Db } from '../types.ts';

export async function finishProviderCleanup(
  db: Db,
  request: {
    id: string;
    executionToken: string;
    attempts: number;
    outcome: CleanupFinish;
    now: Date;
  },
): Promise<'finished' | 'lost'> {
  const { outcome, now } = request;
  const owned = and(
    eq(providerCleanup.id, request.id),
    eq(providerCleanup.state, 'running'),
    eq(providerCleanup.executionToken, request.executionToken),
  );
  const released = { executionToken: null, startedAt: null, updatedAt: now };
  const changes =
    outcome.kind === 'succeeded'
      ? {
          ...released,
          state: 'succeeded' as const,
          payload: null,
          finishedAt: now,
        }
      : outcome.kind === 'retry'
        ? {
            ...released,
            state: 'pending' as const,
            nextAttemptAt: new Date(
              now.getTime() +
                PROVIDER_CLEANUP_BACKOFF_MS * 2 ** request.attempts,
            ),
          }
        : outcome.kind === 'manual'
          ? {
              ...released,
              state: 'manual' as const,
              reason: outcome.reason,
              finishedAt: now,
            }
          : {
              state: 'uncertain' as const,
              reason: 'ambiguous-result' as const,
              updatedAt: now,
            };
  const rows = await db
    .update(providerCleanup)
    .set(changes)
    .where(owned)
    .returning({ id: providerCleanup.id });
  return rows.length === 0 ? 'lost' : 'finished';
}
