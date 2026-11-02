import 'server-only';

import { schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import type { BriefChoice, DbTransaction } from '../types.ts';

const { projects } = schema;

export async function applySchedule(
  tx: DbTransaction,
  projectId: string,
  choice: BriefChoice,
): Promise<void> {
  await tx
    .update(projects)
    .set(
      choice.useDefault
        ? { briefTime: null, briefTimezone: null, briefQuietDay: null }
        : {
            briefTime: choice.schedule.time,
            briefTimezone: choice.schedule.timezone,
            briefQuietDay: choice.schedule.quietDay,
          },
    )
    .where(eq(projects.id, projectId));
}
