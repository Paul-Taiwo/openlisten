'use server';

import { projectPacks, schema } from '@openlisten/core';
import { and, eq, isNull } from 'drizzle-orm';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { projectChangeInputSchema } from '../../schemas.ts';
import { runtimeConfig } from '../../server/runtimeConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverPacks } from '../../server/serverPacks.ts';
import { xQuery } from '../../setup/xQuery.ts';
import type { ProjectChange, XQueryState } from '../../types.ts';
import { proposedProject } from '../proposedProject.ts';
import { xPolling } from '../xPolling.ts';

const { projects } = schema;

export async function xQueryAction(
  projectId: string,
  change: ProjectChange,
): Promise<XQueryState> {
  const admitted = await admitScopedAction(
    ['manage-project'],
    { projectId },
    projectChangeInputSchema,
    { projectId, change },
  );
  if (admitted.status !== 'admitted') return { status: 'invalid' };
  const { context, input } = admitted;
  const [project] = await serverDb()
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, context.workspaceId),
        eq(projects.id, input.projectId),
        eq(projects.draft, false),
        isNull(projects.deletedAt),
      ),
    );
  if (project === undefined || !(await xPolling(serverDb(), project.id)))
    return { status: 'off' };
  const effective = await runtimeConfig(context);
  if (effective.status !== 'ok') return { status: 'off' };
  const proposed = proposedProject(project, input.change);
  return xQuery(
    effective.config,
    proposed,
    projectPacks(await serverPacks(), proposed),
  );
}
