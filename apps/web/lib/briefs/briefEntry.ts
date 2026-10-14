import 'server-only';

import { briefSchema } from '@openlisten/outputs';

import { serverLogger } from '../server/serverLogger.ts';
import type { BriefEntry } from '../types.ts';

export function briefEntry(row: { date: string; data: unknown }): BriefEntry[] {
  const parsed = briefSchema.safeParse(row.data);
  if (parsed.success) return [{ date: row.date, brief: parsed.data }];
  serverLogger().error(
    { date: row.date, issues: parsed.error.issues.length },
    'Stored brief does not match the brief schema',
  );
  return [];
}
