import {
  createBudgetGuard,
  schema,
  SUGGEST_INTERVAL_DAYS,
  capRule,
  refusedBeforeDispatch,
  stoppedWork,
  policyRefusal,
} from '@openlisten/core';
import {
  discoverKeywords,
  estimateDiscoveryInputBytes,
  llmCostUsd,
  LlmRejectedError,
  PROVIDER_OVERHEAD_TOKENS,
} from '@openlisten/llm';
import { and, desc, eq, gte, isNotNull, isNull, max } from 'drizzle-orm';

import { MS_PER_DAY, SUGGEST_QUERY_KEY } from '../constants.ts';
import { ProviderOutcomeError } from '../execution/providerOutcomeError.ts';
import { lockProjectSuggestions } from '../locks/lockProjectSuggestions.ts';
import type { SuggestDeps, SuggestOutcome } from '../types.ts';
import { suggestionDue } from './suggestionDue.ts';
import { trackedTerms } from './trackedTerms.ts';

const { keywordSuggestions, mentions, projects } = schema;

export async function discoverSuggestions(
  deps: SuggestDeps,
  projectId: string,
): Promise<SuggestOutcome> {
  const { db, llm, config, now } = deps;
  return db.transaction(async (tx) => {
    await lockProjectSuggestions(tx, projectId);
    const [project] = await tx
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.draft, false),
          isNull(projects.deletedAt),
          eq(projects.sample, false),
        ),
      );
    if (project === undefined) return 'missing';
    if (!suggestionDue(project.suggestedAt, now())) return 'not-due';
    if (llm === null) return 'no-llm';
    const posts = await tx
      .select({ id: mentions.id, text: mentions.text })
      .from(mentions)
      .where(
        and(
          eq(mentions.projectId, projectId),
          gte(
            mentions.createdAt,
            new Date(now().getTime() - SUGGEST_INTERVAL_DAYS * MS_PER_DAY),
          ),
          isNull(mentions.duplicateOf),
          isNotNull(mentions.label),
          gte(mentions.relevance, config.BRIEF_MIN_RELEVANCE),
        ),
      )
      .orderBy(desc(mentions.relevance), desc(mentions.createdAt))
      .limit(config.SUGGEST_MAX_POSTS);
    const markScanned = () =>
      tx
        .update(projects)
        .set({ suggestedAt: now() })
        .where(eq(projects.id, projectId));
    if (posts.length === 0) {
      await markScanned();
      return 'no-posts';
    }
    const input = {
      project: {
        name: project.name,
        description: project.description,
        keywords: trackedTerms(project),
      },
      posts: posts.map((post) => ({
        id: post.id,
        text: post.text.slice(0, config.SUGGEST_POST_CHARS),
      })),
      maxTerms: config.SUGGEST_MAX_TERMS,
    };
    const worstCase =
      llm.provider.billedCallsPerRequest *
      llmCostUsd(llm, {
        inputTokens:
          estimateDiscoveryInputBytes(input) + PROVIDER_OVERHEAD_TOKENS,
        outputTokens: config.LLM_MAX_OUTPUT_TOKENS,
      });
    const reservation = await createBudgetGuard({
      logger: deps.logger,
      db,
      projectId,
      provider: 'llm',
      cap: capRule('llm', config, deps.limits),
      warningPercent: config.BUDGET_WARNING_PERCENT,
      now,
    }).reserve({
      worstCaseUsd: worstCase,
      queryKey: SUGGEST_QUERY_KEY,
      operation: 'llm-keyword-discovery',
    });
    const result = await discoverKeywords(llm.provider, input).catch(
      async (error: unknown) => {
        const unsent =
          error instanceof LlmRejectedError || refusedBeforeDispatch(error);
        await reservation.closeAfterFailure(error, unsent ? 0 : worstCase);
        if (stoppedWork(error)) throw error;
        throw new ProviderOutcomeError('Keyword discovery failed', {
          cause: error,
          attributable:
            !(error instanceof LlmRejectedError) && !policyRefusal(error),
        });
      },
    );
    await reservation.settle(
      result.usage === null ? worstCase : llmCostUsd(llm, result.usage),
      result.usage === null ? 'conservative' : 'reported',
    );
    if (result.terms === null)
      throw new ProviderOutcomeError(
        'Keyword discovery returned no usable answer',
        { cause: null, attributable: true },
      );
    const [locked] = await tx
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .for('update');
    if (locked === undefined) return 'missing';
    const stored = await tx
      .select({ term: keywordSuggestions.term })
      .from(keywordSuggestions)
      .where(eq(keywordSuggestions.projectId, projectId));
    const known = new Set(
      [...stored.map((row) => row.term), ...trackedTerms(locked)].map((term) =>
        term.toLowerCase(),
      ),
    );
    const fresh = result.terms.filter(
      (found) => !known.has(found.term.toLowerCase()),
    );
    if (fresh.length > 0) {
      const [top] = await tx
        .select({ value: max(keywordSuggestions.position) })
        .from(keywordSuggestions)
        .where(eq(keywordSuggestions.projectId, projectId));
      const start = top === undefined || top.value === null ? 0 : top.value + 1;
      await tx.insert(keywordSuggestions).values(
        fresh.map((found, index) => ({
          projectId,
          term: found.term,
          group: found.group,
          position: start + index,
          evidence: found.evidence,
          suggestedAt: now(),
        })),
      );
    }
    await markScanned();
    return fresh.length > 0 ? 'suggested' : 'nothing-new';
  });
}
