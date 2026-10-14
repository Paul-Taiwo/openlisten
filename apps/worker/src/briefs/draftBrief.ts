import {
  BudgetExceededError,
  createBudgetGuard,
  type Project,
} from '@openlisten/core';
import {
  estimateBriefInputBytes,
  LlmRejectedError,
  writeBrief,
  type BriefDraft,
} from '@openlisten/llm';
import type { AlertMention } from '@openlisten/outputs';

import { llmCostUsd } from '../classify/llmCostUsd.ts';
import { BRIEF_QUERY_KEY, PROVIDER_OVERHEAD_TOKENS } from '../constants.ts';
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
    db: deps.db,
    redis: deps.redis,
    projectId: project.id,
    provider: 'llm',
    capUsd: config.LLM_MONTHLY_BUDGET_USD,
    warningPercent: config.BUDGET_WARNING_PERCENT,
    now,
  });
  try {
    const reservation = await budget.reserve(worstCase);
    try {
      const result = await writeBrief(llm.provider, input);
      await reservation.settle(
        result.usage === null ? worstCase : llmCostUsd(llm, result.usage),
        BRIEF_QUERY_KEY,
      );
      return result.draft;
    } catch (error) {
      if (error instanceof LlmRejectedError) await reservation.release();
      else await reservation.settle(worstCase, BRIEF_QUERY_KEY);
      throw error;
    }
  } catch (error) {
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
