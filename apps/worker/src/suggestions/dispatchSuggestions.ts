import { schema, type Config, type Db } from '@openlisten/core';
import type { Queue } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';

import { ISO_DATE_LENGTH, SUGGEST_DISCOVER_JOB } from '../constants.ts';
import { suggestionDue } from './suggestionDue.ts';

const { projects } = schema;

export async function dispatchSuggestions(
  db: Db,
  queue: Queue,
  config: Config,
  now: () => Date,
  workspaces: string[],
): Promise<number> {
  if (workspaces.length === 0) return 0;
  const current = now();
  const day = current.toISOString().slice(0, ISO_DATE_LENGTH);
  const due = (
    await db
      .select({ id: projects.id, suggestedAt: projects.suggestedAt })
      .from(projects)
      .where(
        and(
          eq(projects.draft, false),
          inArray(projects.workspaceId, workspaces),
        ),
      )
  ).filter((project) => suggestionDue(project.suggestedAt, current));
  for (const project of due)
    await queue.add(
      SUGGEST_DISCOVER_JOB,
      { projectId: project.id },
      {
        jobId: `suggest:${project.id}:${day}`,
        attempts: config.POLL_JOB_ATTEMPTS,
        backoff: { type: 'exponential', delay: config.POLL_BACKOFF_MS },
      },
    );
  return due.length;
}
