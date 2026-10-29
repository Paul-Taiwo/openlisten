'use server';

import {
  BudgetExceededError,
  createBudgetGuard,
  schema,
  capRule,
  refusalOutcome,
  refusedBeforeDispatch,
  workspaceFetch,
} from '@openlisten/core';
import { eq } from 'drizzle-orm';
import {
  estimateSuggestInputBytes,
  llmCostUsd,
  LlmRejectedError,
  PROVIDER_OVERHEAD_TOKENS,
  resolveLlm,
  suggestKeywords,
  type SuggestResult,
} from '@openlisten/llm';

import { actionScope } from '../auth/actionScope.ts';
import { liveAuthority } from '../auth/liveAuthority.ts';
import {
  KEYWORD_CHOICES_MAX,
  SUGGEST_QUERY_KEY,
  PAID_PROJECT_CAPABILITIES,
} from '../constants.ts';
import { runtimeConfig } from '../server/runtimeConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverLogger } from '../server/serverLogger.ts';
import { serverRedis } from '../server/serverRedis.ts';
import type { SuggestOutcome } from '../types.ts';
import { keywordChoices } from './keywordChoices.ts';
import { lockProject } from '../projects/lockProject.ts';
import { setupDraft } from './setupDraft.ts';
import { usableTerm } from './usableTerm.ts';

const { keywordSuggestions } = schema;

export async function generateSuggestionsAction(
  projectId: string,
): Promise<SuggestOutcome> {
  const context = await actionScope(PAID_PROJECT_CAPABILITIES, { projectId });
  if (context === null) return { status: 'failed' };
  const draft = await setupDraft(context.workspaceId, projectId);
  if (draft === null) return { status: 'failed' };
  const effective = await runtimeConfig(context);
  if (effective.status !== 'ok') return { status: 'failed' };
  const { config, limits } = effective;
  const llm = resolveLlm(
    config,
    workspaceFetch(serverDb(), context.workspaceId, 'credentialed'),
  );
  if (llm.status === 'disabled') return { status: 'no-ai' };
  if ((await keywordChoices(draft.id)).length >= KEYWORD_CHOICES_MAX)
    return { status: 'full' };
  const { setup } = llm;
  const input = {
    name: draft.name,
    website: draft.website,
    xHandle: draft.xHandle,
    description: draft.description,
  };
  const worstCase =
    setup.provider.billedCallsPerRequest *
    llmCostUsd(setup, {
      inputTokens: estimateSuggestInputBytes(input) + PROVIDER_OVERHEAD_TOKENS,
      outputTokens: config.LLM_MAX_OUTPUT_TOKENS,
    });
  const budget = createBudgetGuard({
    logger: serverLogger(),
    db: serverDb(),
    redis: serverRedis(),
    projectId: draft.id,
    provider: 'llm',
    cap: capRule('llm', config, limits),
    warningPercent: config.BUDGET_WARNING_PERCENT,
    now: () => new Date(),
  });
  if (!(await liveAuthority(context)(serverDb(), context.capabilities)))
    return { status: 'failed' };
  try {
    const reservation = await budget.reserve(worstCase);
    let result: SuggestResult;
    try {
      result = await suggestKeywords(setup.provider, input);
    } catch (error) {
      await reservation.closeAfterFailure(
        error,
        error instanceof LlmRejectedError || refusedBeforeDispatch(error)
          ? 0
          : worstCase,
        SUGGEST_QUERY_KEY,
        'llm-keyword-suggestions',
      );
      throw error;
    }
    await reservation.settle(
      result.usage === null ? worstCase : llmCostUsd(setup, result.usage),
      SUGGEST_QUERY_KEY,
    );
    const { suggestions } = result;
    if (suggestions === null) return { status: 'failed' };
    const stored = await serverDb().transaction(async (tx) => {
      if ((await lockProject(tx, context, draft.id, true)) === null)
        return false;
      const existing = await tx
        .select({
          term: keywordSuggestions.term,
          position: keywordSuggestions.position,
        })
        .from(keywordSuggestions)
        .where(eq(keywordSuggestions.projectId, draft.id));
      const known = new Set(existing.map(({ term }) => term.toLowerCase()));
      const offset =
        Math.max(-1, ...existing.map(({ position }) => position ?? -1)) + 1;
      const usable = suggestions
        .map((item, index) => ({ ...item, position: offset + index }))
        .filter(
          ({ term, group }) =>
            usableTerm(term, group) && !known.has(term.toLowerCase()),
        )
        .slice(0, Math.max(0, KEYWORD_CHOICES_MAX - existing.length));
      if (usable.length > 0)
        await tx
          .insert(keywordSuggestions)
          .values(usable.map((item) => ({ ...item, projectId: draft.id })))
          .onConflictDoNothing();
      return true;
    });
    if (!stored) return { status: 'failed' };
    return { status: 'ok', suggestions: await keywordChoices(draft.id) };
  } catch (error) {
    serverLogger().warn(
      { err: error, projectId: draft.id },
      'Keyword suggestions unavailable',
    );
    if (error instanceof BudgetExceededError) return { status: 'budget' };
    return { status: refusalOutcome(error) ?? 'failed' };
  }
}
