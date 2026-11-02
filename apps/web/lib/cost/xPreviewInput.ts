import 'server-only';

import {
  projectPacks,
  schema,
  type Db,
  type Project,
  type RegionPack,
  sourceInterval,
} from '@openlisten/core';
import { xConfigFromEnv, type XInput } from '@openlisten/sources';
import { and, eq } from 'drizzle-orm';
import type { ReadyConfig } from '../types.ts';

const { sources } = schema;

export async function xPreviewInput(
  db: Db,
  { config, limits }: ReadyConfig,
  packs: RegionPack[],
  project: Project,
): Promise<XInput | null> {
  const [xSource] = await db
    .select({ pollIntervalMinutes: sources.pollIntervalMinutes })
    .from(sources)
    .where(and(eq(sources.projectId, project.id), eq(sources.type, 'x')));
  if (xSource === undefined) return null;
  const xConfig = xConfigFromEnv(config, {
    projectId: project.id,
    ownHandle: project.xHandle ?? undefined,
    pollIntervalMinutes: sourceInterval(
      'x',
      xSource.pollIntervalMinutes,
      config,
      limits,
    ),
  });
  if (xConfig === null) return null;
  return {
    config: xConfig,
    cursor: null,
    keywords: project.keywords,
    negativeKeywords: project.negativeKeywords,
    packs: projectPacks(packs, project),
  };
}
