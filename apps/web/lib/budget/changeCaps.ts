import 'server-only';

import { CAP_COLUMNS, schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { confirmAccountPassword } from '../auth/confirmAccountPassword.ts';
import { recheckScope } from '../auth/recheckScope.ts';
import { BUDGET_PROVIDERS } from '../constants.ts';
import { serverConfig } from '../server/serverConfig.ts';
import type {
  ActionContext,
  CapChanges,
  CapEditOutcome,
  DbTransaction,
} from '../types.ts';
import { envCap } from './envCap.ts';

const { projects } = schema;

export async function changeCaps(
  tx: DbTransaction,
  context: ActionContext,
  projectId: string,
  caps: CapChanges,
  password: string | null,
): Promise<CapEditOutcome> {
  const [row] = await tx
    .select({ x: projects.xCapUsd, llm: projects.llmBudgetUsd })
    .from(projects)
    .where(eq(projects.id, projectId))
    .for('update');
  if (row === undefined) return 'invalid';
  const changed = BUDGET_PROVIDERS.filter(
    (provider) => provider in caps && caps[provider] !== row[provider],
  );
  if (changed.length === 0) return 'ok';
  const raising = changed.some((provider) => {
    const fallback = envCap(provider, serverConfig());
    return (caps[provider] ?? fallback) > (row[provider] ?? fallback);
  });
  if (
    !(await recheckScope(
      tx,
      context,
      raising ? ['manage-settings', 'spend'] : ['manage-settings'],
    ))
  )
    return 'invalid';
  if (
    raising &&
    (password === null || !(await confirmAccountPassword(password, tx)))
  )
    return 'password';
  await tx
    .update(projects)
    .set(
      Object.fromEntries(
        changed.map((provider) => [CAP_COLUMNS[provider], caps[provider]]),
      ),
    )
    .where(eq(projects.id, projectId));
  return 'ok';
}
