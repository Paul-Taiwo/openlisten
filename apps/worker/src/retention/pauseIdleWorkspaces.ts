import {
  LIMITED_PLAN_IDS,
  planLimits,
  readAdminSettings,
  schema,
  type Db,
} from '@openlisten/core';
import { and, eq, isNull, lt } from 'drizzle-orm';

import { MS_PER_DAY } from '../constants.ts';

const { workspaces } = schema;

export async function pauseIdleWorkspaces(db: Db, now: Date): Promise<number> {
  const admin = await readAdminSettings(db);
  if (admin.status !== 'ok') return 0;
  let paused = 0;
  for (const plan of LIMITED_PLAN_IDS) {
    const { idlePauseDays } = planLimits(plan, admin.settings);
    const rows = await db
      .update(workspaces)
      .set({ pausedAt: now })
      .where(
        and(
          eq(workspaces.plan, plan),
          isNull(workspaces.pausedAt),
          lt(
            workspaces.lastActiveAt,
            new Date(now.getTime() - idlePauseDays * MS_PER_DAY),
          ),
        ),
      )
      .returning({ id: workspaces.id });
    paused += rows.length;
  }
  return paused;
}
