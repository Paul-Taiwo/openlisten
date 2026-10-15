import 'server-only';

import { schema, type WorkspaceContext } from '@openlisten/core';
import { xPreviewKey } from '@openlisten/sources';
import { eq } from 'drizzle-orm';

import { MS_PER_SECOND, PREVIEW_MEMORY_KEY } from '../constants.ts';
import { previewMemorySchema } from '../schemas.ts';
import { runtimeConfig } from '../server/runtimeConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverLogger } from '../server/serverLogger.ts';
import { serverPacks } from '../server/serverPacks.ts';
import { serverRedis } from '../server/serverRedis.ts';
import type { ReadyPreview } from '../types.ts';
import { xPreviewInput } from './xPreviewInput.ts';

const { projects } = schema;

function storedMemory(value: string | null) {
  if (value === null) return null;
  try {
    const parsed = previewMemorySchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function readyPreview(
  context: WorkspaceContext,
  projectId: string,
  now: Date,
): Promise<ReadyPreview> {
  const stored = await serverRedis()
    .get(`${PREVIEW_MEMORY_KEY}:${projectId}`)
    .catch((error: unknown) => {
      serverLogger().warn(
        { err: error, projectId },
        'Remembered X cost preview could not be read',
      );
      return null;
    });
  const memory = storedMemory(stored);
  if (memory === null) return { status: 'none' };
  const { config } = await runtimeConfig(context);
  const [project] = await serverDb()
    .select()
    .from(projects)
    .where(eq(projects.id, projectId));
  if (project === undefined) return { status: 'none' };
  const { sampledAt } = memory;
  if (project.keywords.length === 0) return { status: 'changed', sampledAt };
  const input = await xPreviewInput(
    serverDb(),
    config,
    await serverPacks(),
    project,
  );
  if (input === null || xPreviewKey(input) !== memory.fingerprint)
    return { status: 'changed', sampledAt };
  const ageMs = now.getTime() - Date.parse(sampledAt);
  if (ageMs > config.X_PREVIEW_CACHE_TTL_SECONDS * MS_PER_SECOND)
    return { status: 'expired', sampledAt };
  return {
    status: 'fresh',
    sampledAt,
    estimatedMonthlyCostUsd: memory.estimatedMonthlyCostUsd,
    lowerBound: memory.lowerBound,
  };
}
