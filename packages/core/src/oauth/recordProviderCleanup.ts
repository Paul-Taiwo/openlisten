import { randomUUID } from 'node:crypto';

import {
  CLEANUP_TARGET_MAX,
  OAUTH_CLEANUP_OPERATIONS,
  PROVIDER_CLEANUP_DEADLINE_MS,
} from '../constants.ts';
import { encryptBound } from '../crypto/encryptBound.ts';
import { providerCleanupContext } from '../crypto/providerCleanupContext.ts';
import { providerCleanup } from '../db/schema.ts';
import type {
  CleanupPayload,
  CleanupSourceKind,
  DbTransaction,
  OAuthProvider,
} from '../types.ts';

export async function recordProviderCleanup(
  tx: DbTransaction,
  key: string | undefined,
  cleanup: {
    provider: OAuthProvider;
    applicationId: string;
    projectId: string;
    sourceKind: CleanupSourceKind;
    sourceId: string;
    sourceGeneration: number;
    payload: CleanupPayload | null;
    target: string | null;
    now: Date;
  },
): Promise<void> {
  const id = randomUUID();
  const { provider, payload, now } = cleanup;
  const pending = payload?.operation === 'discord-webhook-delete';
  await tx.insert(providerCleanup).values({
    id,
    provider,
    applicationId: cleanup.applicationId,
    projectId: cleanup.projectId,
    sourceKind: cleanup.sourceKind,
    sourceId: cleanup.sourceId,
    sourceGeneration: cleanup.sourceGeneration,
    operation: OAUTH_CLEANUP_OPERATIONS[provider],
    state: pending ? 'pending' : 'manual',
    reason: pending
      ? null
      : provider === 'linear'
        ? 'shared-authorization'
        : 'manual-required',
    payload:
      payload === null || key === undefined
        ? null
        : encryptBound(
            JSON.stringify(payload),
            key,
            providerCleanupContext(provider, cleanup.applicationId, id),
          ),
    target: cleanup.target?.slice(0, CLEANUP_TARGET_MAX) ?? null,
    nextAttemptAt: pending ? now : null,
    finishedAt: pending ? null : now,
    expiresAt: new Date(now.getTime() + PROVIDER_CLEANUP_DEADLINE_MS),
    createdAt: now,
    updatedAt: now,
  });
}
