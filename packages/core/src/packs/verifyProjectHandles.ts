import { and, eq, isNull } from 'drizzle-orm';

import { capRule } from '../budget/capRule.ts';
import { createBudgetGuard } from '../budget/createBudgetGuard.ts';
import { projects } from '../db/schema.ts';
import { workspaceFetch } from '../network/workspaceFetch.ts';
import { effectiveConfig } from '../settings/effectiveConfig.ts';
import type { HandleCheckResult, HandleVerification } from '../types.ts';

export async function verifyProjectHandles({
  db,
  env,
  projectId,
  packs,
  check,
  logger,
  now,
}: HandleVerification): Promise<HandleCheckResult> {
  const [project] = await db
    .select({ id: projects.id, workspaceId: projects.workspaceId })
    .from(projects)
    .where(
      and(
        eq(projects.id, projectId),
        eq(projects.draft, false),
        isNull(projects.deletedAt),
        eq(projects.sample, false),
      ),
    );
  if (project === undefined)
    throw new Error(
      '--project must identify an existing project; handle costs are charged to its X budget',
    );
  const effective = await effectiveConfig(db, env, project.workspaceId);
  if (effective.status !== 'ok')
    throw new Error(
      `The project's workspace settings can't be used (${effective.status}). Fix them in the app.`,
    );
  const { config, limits } = effective;
  if (config.X_BEARER_TOKEN === undefined)
    throw new Error(
      'Save an X bearer token in the workspace before the paid handle check',
    );
  return check(packs, {
    budget: createBudgetGuard({
      logger,
      db,
      projectId,
      provider: 'x',
      cap: capRule('x', config, limits),
      warningPercent: config.BUDGET_WARNING_PERCENT,
      now,
    }),
    bearerToken: config.X_BEARER_TOKEN,
    pricePerUserRead: config.X_PRICE_PER_USER_READ,
    timeoutMs: config.X_REQUEST_TIMEOUT_MS,
    fetch: workspaceFetch(db, project.workspaceId, 'credentialed'),
  });
}
