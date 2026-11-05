import {
  schema,
  type Db,
  type Logger,
  type RegionPack,
} from '@openlisten/core';
import { and, eq, isNull } from 'drizzle-orm';

export async function warnUnavailablePacks(
  db: Db,
  installed: RegionPack[],
  logger: Logger,
): Promise<number> {
  const available = new Set(installed.map((pack) => pack.id));
  const projects = await db
    .select({ id: schema.projects.id, packs: schema.projects.packs })
    .from(schema.projects)
    .where(
      and(
        eq(schema.projects.draft, false),
        eq(schema.projects.sample, false),
        isNull(schema.projects.deletedAt),
      ),
    );
  let warned = 0;
  for (const project of projects) {
    const unavailable = project.packs.filter((code) => !available.has(code));
    if (unavailable.length === 0) continue;
    warned += 1;
    logger.warn(
      { projectId: project.id, unavailable },
      'Region packs unavailable; listening continues without their local context',
    );
  }
  return warned;
}
