import { eq } from 'drizzle-orm';

import { CAP_COLUMNS } from '../constants.ts';
import { projects } from '../db/schema.ts';
import type { BudgetProvider, CapRule, Db, DbTransaction } from '../types.ts';

export async function projectCap(
  db: Db | DbTransaction,
  projectId: string,
  provider: BudgetProvider,
  rule: CapRule,
): Promise<number> {
  const [row] = await db
    .select({ cap: projects[CAP_COLUMNS[provider]] })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (row === undefined) throw new Error(`Project ${projectId} is missing`);
  return Math.min(row.cap ?? rule.defaultUsd, rule.maxUsd);
}
