import { and, desc, eq, ne, sql } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { PROVIDER_CLEANUP_LISTED } from '../constants.ts';
import { decryptBound } from '../crypto/decryptBound.ts';
import { providerCleanupContext } from '../crypto/providerCleanupContext.ts';
import { providerCleanup } from '../db/schema.ts';
import { cleanupPayloadSchema } from '../schemas.ts';
import { parseJson } from '../settings/parseJson.ts';
import type { CleanupCursor, CleanupPage, Db, EnvSource } from '../types.ts';

function slackLink(
  row: typeof providerCleanup.$inferSelect,
  key: string | undefined,
): string | null {
  if (
    key === undefined ||
    row.payload === null ||
    row.operation !== 'slack-manual'
  )
    return null;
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
    return parsed.success && parsed.data.operation === 'slack-manual'
      ? parsed.data.configurationUrl
      : null;
  } catch {
    return null;
  }
}

export async function readProviderCleanup(
  db: Db,
  env: EnvSource,
  projectId: string,
  before: CleanupCursor | null,
): Promise<CleanupPage> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  const rows = await db
    .select()
    .from(providerCleanup)
    .where(
      and(
        eq(providerCleanup.projectId, projectId),
        ne(providerCleanup.state, 'succeeded'),
        before === null
          ? undefined
          : sql`(${providerCleanup.createdAt}, ${providerCleanup.id}) < (${before.createdAt.toISOString()}::timestamptz, ${before.id}::uuid)`,
      ),
    )
    .orderBy(desc(providerCleanup.createdAt), desc(providerCleanup.id))
    .limit(PROVIDER_CLEANUP_LISTED + 1);
  const page = rows.slice(0, PROVIDER_CLEANUP_LISTED);
  const last = page.at(-1);
  return {
    items: page.map((row) => ({
      id: row.id,
      provider: row.provider,
      state: row.state,
      reason: row.reason,
      configurationUrl: slackLink(row, key),
      target: row.target,
      createdAt: row.createdAt,
    })),
    next:
      rows.length > PROVIDER_CLEANUP_LISTED && last !== undefined
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}
