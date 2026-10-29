import {
  BudgetExceededError,
  createBudgetGuard,
  type Project,
  capRule,
  refusedBeforeDispatch,
  stoppedWork,
} from '@openlisten/core';
import {
  estimateBriefInputBytes,
  llmCostUsd,
  LlmRejectedError,
  PROVIDER_OVERHEAD_TOKENS,
  writeBrief,
  type BriefDraft,
} from '@openlisten/llm';
import type { AlertMention } from '@openlisten/outputs';

import { BRIEF_QUERY_KEY } from '../constants.ts';
import type { BriefDeps } from '../types.ts';

export async function draftBrief(
  deps: BriefDeps,
  project: Project,
  mentions: AlertMention[],
  now: () => Date,
): Promise<BriefDraft | null> {
  const { llm, config, logger } = deps;
  if (llm === null || mentions.length === 0) return null;
  const input = {
    project,
    mentions: mentions.map((mention) => ({
      id: mention.id,
      sourceType: mention.sourceType,
      label: mention.label,
      text: mention.summary ?? mention.text,
    })),
  };
  const worstCase =
    llm.provider.billedCallsPerRequest *
    llmCostUsd(llm, {
      inputTokens: estimateBriefInputBytes(input) + PROVIDER_OVERHEAD_TOKENS,
      outputTokens: config.LLM_MAX_OUTPUT_TOKENS,
    });
  const budget = createBudgetGuard({
    logger: logger,
    db: deps.db,
    projectId: project.id,
    provider: 'llm',
    cap: capRule('llm', config, deps.limits),
    warningPercent: config.BUDGET_WARNING_PERCENT,
    now,
  });
  try {
    const reservation = await budget.reserve({
      worstCaseUsd: worstCase,
      queryKey: BRIEF_QUERY_KEY,
      operation: 'llm-brief',
    });
    const result = await writeBrief(llm.provider, input).catch(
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
    return result.draft;
  } catch (error) {
    if (stoppedWork(error)) throw error;
    logger.warn(
      {
        err: error,
        projectId: project.id,
        budgetExhausted: error instanceof BudgetExceededError,
      },
      'LLM brief unavailable; building the brief without it',
    );
    return null;
  }
}
