import { schema, type Db, type Project } from '@openlisten/core';
import { and, asc, eq, gt, isNull, lte } from 'drizzle-orm';

const { projects } = schema;

export async function projectsAfter(
  db: Db,
  workspaceId: string,
  cursor: string | null,
  limit: number,
): Promise<Project[]> {
  const live = and(
    eq(projects.workspaceId, workspaceId),
    eq(projects.draft, false),
    isNull(projects.deletedAt),
    eq(projects.sample, false),
  );
  const after = await db
    .select()
    .from(projects)
    .where(cursor === null ? live : and(live, gt(projects.id, cursor)))
    .orderBy(asc(projects.id))
    .limit(limit);
  if (cursor === null || after.length >= limit) return after;
  const wrapped = await db
    .select()
    .from(projects)
    .where(and(live, lte(projects.id, cursor)))
    .orderBy(asc(projects.id))
    .limit(limit - after.length);
  return [...after, ...wrapped];
}
