'use server';

import { projectPacks, schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { requireSession } from '../auth/requireSession.ts';
import { projectChangeSchema, projectIdSchema } from '../schemas.ts';
import { runtimeConfig } from '../server/runtimeConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverPacks } from '../server/serverPacks.ts';
import { xQuery } from '../setup/xQuery.ts';
import type { ProjectChange, XQueryState } from '../types.ts';
import { proposedProject } from './proposedProject.ts';
import { xPolling } from './xPolling.ts';

const { projects } = schema;

export async function xQueryAction(
  projectId: string,
  change: ProjectChange,
): Promise<XQueryState> {
  await requireSession();
  const id = projectIdSchema.safeParse(projectId);
  const parsed = projectChangeSchema.safeParse(change);
  if (!id.success || !parsed.success) return { status: 'invalid' };
  const [project] = await serverDb()
    .select()
    .from(projects)
    .where(and(eq(projects.id, id.data), eq(projects.draft, false)));
  if (project === undefined || !(await xPolling(serverDb(), project.id)))
    return { status: 'off' };
  const effective = await runtimeConfig(projectId);
  if (effective.status === 'unreadable') return { status: 'off' };
  const proposed = proposedProject(project, parsed.data);
  return xQuery(
    effective.config,
    proposed,
    projectPacks(await serverPacks(), proposed),
  );
}
