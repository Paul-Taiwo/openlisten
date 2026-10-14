import 'server-only';

import { schema } from '@openlisten/core';
import { asc } from 'drizzle-orm';

import { serverDb } from '../server/serverDb.ts';
import type { ProjectChoice } from '../types.ts';
import { selectedProjectId } from './selectedProjectId.ts';

const { projects } = schema;

export async function projectChoice(): Promise<ProjectChoice> {
  const all = await serverDb()
    .select({ id: projects.id, name: projects.name, packs: projects.packs })
    .from(projects)
    .orderBy(asc(projects.name));
  const wanted = await selectedProjectId();
  const chosen = all.find((project) => project.id === wanted);
  if (chosen !== undefined) return { all, current: chosen };
  const [first] = all;
  if (first === undefined) return { all, current: null };
  return { all, current: first };
}
