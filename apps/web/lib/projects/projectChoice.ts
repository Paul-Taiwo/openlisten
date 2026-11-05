import 'server-only';

import { schema } from '@openlisten/core';
import { and, asc, eq, isNull } from 'drizzle-orm';

import { serverDb } from '../server/serverDb.ts';
import type { ProjectChoice } from '../types.ts';
import { selectedProjectId } from './selectedProjectId.ts';

const { projects } = schema;

export async function projectChoice(
  workspaceId: string,
): Promise<ProjectChoice> {
  const all = await serverDb()
    .select({
      id: projects.id,
      name: projects.name,
      packs: projects.packs,
      sample: projects.sample,
    })
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, workspaceId),
        eq(projects.draft, false),
        isNull(projects.deletedAt),
      ),
    )
    .orderBy(asc(projects.name));
  const wanted = await selectedProjectId();
  const chosen = all.find((project) => project.id === wanted);
  if (chosen !== undefined) return { all, current: chosen };
  const [first] = all;
  if (first === undefined) return { all, current: null };
  return { all, current: first };
}
