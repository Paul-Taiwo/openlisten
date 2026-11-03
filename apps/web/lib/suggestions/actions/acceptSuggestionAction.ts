'use server';

import {
  effectiveConfig,
  lockSettings,
  projectPacks,
  schema,
} from '@openlisten/core';
import { keywordTermSchema } from '@openlisten/llm';
import { and, eq } from 'drizzle-orm';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import {
  ACCEPTABLE_SUGGESTION_GROUPS,
  KEYWORD_CHOICES_MAX,
  PAID_PROJECT_CAPABILITIES,
} from '../../constants.ts';
import { lockProject } from '../../projects/lockProject.ts';
import { suggestionTargetSchema } from '../../schemas.ts';
import { runtimeConfig } from '../../server/runtimeConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverPacks } from '../../server/serverPacks.ts';
import { activeTerms } from '../../settings/activeTerms.ts';
import { overKeywordLimit } from '../../plans/overKeywordLimit.ts';
import { proposedProject } from '../../settings/proposedProject.ts';
import { xPolling } from '../../settings/xPolling.ts';
import { usableTerm } from '../../setup/usableTerm.ts';
import { xQuery } from '../../setup/xQuery.ts';
import type { SuggestionOutcome } from '../../types.ts';

const { keywordSuggestions, projects } = schema;

export async function acceptSuggestionAction(
  projectId: string,
  suggestionId: string,
): Promise<SuggestionOutcome> {
  const admitted = await admitScopedAction(
    PAID_PROJECT_CAPABILITIES,
    { projectId },
    suggestionTargetSchema,
    { projectId, suggestionId },
  );
  if (admitted.status !== 'admitted') return 'invalid';
  const { context, input } = admitted;
  const installed = await serverPacks();
  const effective = await runtimeConfig(context);
  return serverDb().transaction(async (tx) => {
    await lockSettings(tx, context.workspaceId);
    const locked = await lockProject(tx, context, input.projectId, false);
    if (locked === null) return 'invalid';
    const [row] = await tx
      .select()
      .from(keywordSuggestions)
      .where(
        and(
          eq(keywordSuggestions.id, input.suggestionId),
          eq(keywordSuggestions.projectId, input.projectId),
        ),
      )
      .for('update');
    if (row === undefined) return 'invalid';
    if (row.status !== 'pending') return 'resolved';
    const term = keywordTermSchema.safeParse(row.term);
    if (
      !term.success ||
      !ACCEPTABLE_SUGGESTION_GROUPS.includes(row.group) ||
      !usableTerm(term.data, row.group)
    )
      return 'invalid';
    const proposed = proposedProject(locked, { kind: 'term', term: term.data });
    if (activeTerms(proposed).size > KEYWORD_CHOICES_MAX) return 'full';
    if (effective.status !== 'ok') return 'failed';
    const live = await effectiveConfig(tx, process.env, context.workspaceId);
    if (live.status !== 'ok') return 'failed';
    if (overKeywordLimit(live.plan, proposed.keywords, locked.keywords))
      return 'plan-keywords';
    if (await xPolling(tx, input.projectId)) {
      if (
        xQuery(effective.config, proposed, projectPacks(installed, proposed))
          .status === 'invalid'
      )
        return 'x-query';
    }
    await tx
      .update(projects)
      .set({ keywords: proposed.keywords })
      .where(eq(projects.id, input.projectId));
    await tx
      .update(keywordSuggestions)
      .set({ status: 'accepted' })
      .where(eq(keywordSuggestions.id, row.id));
    return 'ok';
  });
}
