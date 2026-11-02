import 'server-only';

import { schema } from '@openlisten/core';
import { desc, eq } from 'drizzle-orm';

import { BRIEF_HISTORY_LIMIT } from '../constants.ts';
import { serverDb } from '../server/serverDb.ts';
import type { BriefEntry } from '../types.ts';
import { briefEntry } from './briefEntry.ts';

const { briefs } = schema;

export async function briefHistory(projectId: string): Promise<BriefEntry[]> {
  const rows = await serverDb()
    .select({ date: briefs.date, data: briefs.data })
    .from(briefs)
    .where(eq(briefs.projectId, projectId))
    .orderBy(desc(briefs.date))
    .limit(BRIEF_HISTORY_LIMIT);
  return rows.flatMap(briefEntry);
}
