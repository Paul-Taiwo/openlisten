'use server';

import { effectiveConfig } from '@openlisten/core';

import { actionScope } from '../auth/actionScope.ts';
import { lockProject } from '../projects/lockProject.ts';
import { keywordChoicesSchema, projectIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { KeywordChoice, KeywordsSaveResult } from '../types.ts';
import { overKeywordLimit } from '../plans/overKeywordLimit.ts';
import { applyKeywords } from './applyKeywords.ts';
import { keywordColumns } from './keywordColumns.ts';
import { uniqueChoices } from './uniqueChoices.ts';

export async function saveKeywordsAction(
  projectId: string,
  choices: KeywordChoice[],
): Promise<KeywordsSaveResult> {
  const context = await actionScope(['manage-project'], { projectId });
  if (context === null) return { ok: false };
  const id = projectIdSchema.safeParse(projectId);
  const parsed = keywordChoicesSchema.safeParse(choices);
  if (!id.success || !parsed.success) return { ok: false };
  const unique = uniqueChoices(parsed.data);
  const effective = await effectiveConfig(
    serverDb(),
    process.env,
    context.workspaceId,
  );
  if (effective.status !== 'ok') return { ok: false };
  if (overKeywordLimit(effective.plan, keywordColumns(unique).keywords))
    return { ok: false, problem: 'plan-keywords' };
  const ok = await serverDb().transaction(async (tx) => {
    if ((await lockProject(tx, context, id.data, true)) === null) return false;
    await applyKeywords(tx, id.data, unique);
    return true;
  });
  return { ok };
}
