import { randomUUID } from 'node:crypto';

import { and, asc, eq, lte } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import {
  PROVIDER_CLEANUP_BACKOFF_MS,
  PROVIDER_CLEANUP_MAX_ATTEMPTS,
} from '../constants.ts';
import { decryptBound } from '../crypto/decryptBound.ts';
import { providerCleanupContext } from '../crypto/providerCleanupContext.ts';
import {
  oauthApplications,
  projects,
  providerCleanup,
  workspaces,
} from '../db/schema.ts';
import { cleanupPayloadSchema } from '../schemas.ts';
import { parseJson } from '../settings/parseJson.ts';
import type {
  CleanupClaim,
  CleanupReason,
  Db,
  EnvSource,
  OAuthProvider,
} from '../types.ts';

function openPayload(
  row: {
    id: string;
    provider: OAuthProvider;
    applicationId: string;
    payload: string | null;
  },
  key: string,
) {
  if (row.payload === null) return null;
  try {
    const parsed = cleanupPayloadSchema.safeParse(
      parseJson(
        decryptBound(
          row.payload,
          key,
          providerCleanupContext(row.provider, row.applicationId, row.id),
        ),
      ),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function claimProviderCleanup(
  db: Db,
  env: EnvSource,
  now: Date,
  maxInspections: number,
): Promise<{ claim: CleanupClaim | null; inspected: number }> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return { claim: null, inspected: 0 };
  return db.transaction(async (tx) => {
    let inspected = 0;
    while (inspected < maxInspections) {
      const [row] = await tx
        .select({
          cleanup: providerCleanup,
          workspaceId: projects.workspaceId,
          status: workspaces.status,
          enabled: oauthApplications.enabled,
        })
        .from(providerCleanup)
        .innerJoin(
          oauthApplications,
          eq(oauthApplications.id, providerCleanup.applicationId),
        )
        .leftJoin(projects, eq(projects.id, providerCleanup.projectId))
        .leftJoin(workspaces, eq(workspaces.id, projects.workspaceId))
        .where(
          and(
            eq(providerCleanup.state, 'pending'),
            lte(providerCleanup.nextAttemptAt, now),
          ),
        )
        .orderBy(asc(providerCleanup.nextAttemptAt), asc(providerCleanup.id))
        .limit(1)
        .for('update', { of: providerCleanup, skipLocked: true });
      if (row === undefined) return { claim: null, inspected };
      inspected += 1;
      const { cleanup } = row;
      const settle = async (reason: CleanupReason) => {
        await tx
          .update(providerCleanup)
          .set({
            state: 'manual',
            reason,
            nextAttemptAt: null,
            finishedAt: now,
            updatedAt: now,
          })
          .where(eq(providerCleanup.id, cleanup.id));
      };
      const payload = openPayload(cleanup, key);
      if (cleanup.expiresAt <= now) await settle('expired');
      else if (cleanup.attempts >= PROVIDER_CLEANUP_MAX_ATTEMPTS)
        await settle('attempts-exhausted');
      else if (row.workspaceId === null) await settle('scope-unavailable');
      else if (payload?.operation !== 'discord-webhook-delete')
        await settle('manual-required');
      else if (row.status !== 'active' || !row.enabled)
        await tx
          .update(providerCleanup)
          .set({
            nextAttemptAt: new Date(
              now.getTime() + PROVIDER_CLEANUP_BACKOFF_MS,
            ),
            updatedAt: now,
          })
          .where(eq(providerCleanup.id, cleanup.id));
      else {
        const executionToken = randomUUID();
        await tx
          .update(providerCleanup)
          .set({
            state: 'running',
            executionToken,
            startedAt: now,
            attempts: cleanup.attempts + 1,
            nextAttemptAt: null,
            updatedAt: now,
          })
          .where(eq(providerCleanup.id, cleanup.id));
        return {
          claim: {
            id: cleanup.id,
            workspaceId: row.workspaceId,
            executionToken,
            attempts: cleanup.attempts + 1,
            webhookId: payload.webhookId,
            webhookToken: payload.webhookToken,
          },
          inspected,
        };
      }
    }
    return { claim: null, inspected };
  });
}
