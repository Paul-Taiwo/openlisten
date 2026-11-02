import {
  BudgetExceededError,
  refusedBeforeDispatch,
  stoppedWork,
} from '@openlisten/core';
import {
  estimateSummaryInputBytes,
  LlmRejectedError,
  summarizeBatch,
  type Classification,
  type LlmSetup,
  llmCostUsd,
  PROVIDER_OVERHEAD_TOKENS,
} from '@openlisten/llm';

import { SUMMARY_QUERY_KEY } from '../constants.ts';
import type { ClassifyContext, PendingMention } from '../types.ts';
import { saveSummaries } from './saveSummaries.ts';

export async function summarizeRelevant(
  context: ClassifyContext,
  llm: LlmSetup,
  pending: PendingMention[],
  labels: Map<string, Classification>,
): Promise<number> {
  const { deps, project } = context;
  if (deps.signal.aborted) return 0;
  const relevant = pending.filter(
    (mention) =>
      (labels.get(mention.id)?.relevance ?? -1) >=
      deps.config.SUMMARY_MIN_RELEVANCE,
  );
  if (relevant.length === 0) return 0;
  const input = { project, mentions: relevant };
  const worstCase =
    llm.provider.billedCallsPerRequest *
    llmCostUsd(llm, {
      inputTokens: estimateSummaryInputBytes(input) + PROVIDER_OVERHEAD_TOKENS,
      outputTokens: deps.config.LLM_MAX_OUTPUT_TOKENS,
    });
  try {
    const reservation = await context.budget.reserve({
      worstCaseUsd: worstCase,
      queryKey: SUMMARY_QUERY_KEY,
      operation: 'llm-summary',
    });
    const result = await summarizeBatch(llm.provider, input).catch(
      async (error: unknown) => {
        await reservation.closeAfterFailure(
          error,
          error instanceof LlmRejectedError || refusedBeforeDispatch(error)
            ? 0
            : worstCase,
        );
        throw error;
      },
    );
    await reservation.settle(
      result.usage === null ? worstCase : llmCostUsd(llm, result.usage),
      result.usage === null ? 'conservative' : 'reported',
    );
    await saveSummaries(context, result.summaries);
    return result.summaries.size;
  } catch (error) {
    if (stoppedWork(error)) throw error;
    deps.logger.warn(
      {
        err: error,
        jobId: context.jobId,
        budgetExhausted: error instanceof BudgetExceededError,
      },
      'Summaries skipped; mentions keep their labels',
    );
    return 0;
  }
}
