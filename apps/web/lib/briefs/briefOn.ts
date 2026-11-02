import 'server-only';

import { schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { serverDb } from '../server/serverDb.ts';
import type { BriefEntry } from '../types.ts';
import { briefEntry } from './briefEntry.ts';

const { briefs } = schema;

export async function briefOn(
  projectId: string,
  date: string,
): Promise<BriefEntry | null> {
  const [row] = await serverDb()
    .select({ date: briefs.date, data: briefs.data })
    .from(briefs)
    .where(and(eq(briefs.projectId, projectId), eq(briefs.date, date)));
  if (row === undefined) return null;
  const [entry] = briefEntry(row);
  return entry ?? null;
}
