'use server';

import { schema } from '@openlisten/core';
import { and, count, gt } from 'drizzle-orm';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { projectById } from '../../projects/projectById.ts';
import { newMentionsInputSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { FeedParams } from '../../types.ts';
import { feedFilters } from '../feedFilters.ts';

const { mentions } = schema;

export async function countNewMentionsAction(
  projectId: string,
  params: FeedParams,
  since: string,
): Promise<number> {
  const admitted = await admitScopedAction(
    ['read'],
    { projectId },
    newMentionsInputSchema,
    { params, since },
  );
  if (admitted.status !== 'admitted') return 0;
  const { context, input } = admitted;
  const choice = await projectById(context.workspaceId, projectId);
  const current = choice?.current ?? null;
  if (current === null) return 0;
  const [row] = await serverDb()
    .select({ total: count() })
    .from(mentions)
    .where(
      and(
        feedFilters(current.id, input.params),
        gt(mentions.foundAt, new Date(input.since)),
      ),
    );
  return row?.total ?? 0;
}
