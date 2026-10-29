import {
  BudgetExceededError,
  projectPacks,
  refusedBeforeDispatch,
  stoppedWork,
  policyRefusal,
  type BudgetReservation,
} from '@openlisten/core';
import {
  ClassifyBatchError,
  classifyBatch,
  estimateInputBytes,
  type LlmSetup,
  llmCostUsd,
  PROVIDER_OVERHEAD_TOKENS,
} from '@openlisten/llm';

import { BUDGET_QUERY_KEY, CLASSIFY_ATTEMPTS } from '../constants.ts';
import { ProviderOutcomeError } from '../execution/providerOutcomeError.ts';
import type {
  ClassifyContext,
  GroupOutcome,
  PendingMention,
} from '../types.ts';
import { saveClassifications } from './saveClassifications.ts';

export async function classifyWithLlm(
  context: ClassifyContext,
  llm: LlmSetup,
  group: PendingMention[],
): Promise<GroupOutcome> {
  const { deps, project } = context;
  if (deps.signal.aborted)
    return {
      exhausted: false,
      failed: [],
      labels: new Map(),
      failure: null,
      stopped: true,
    };
  const input = {
    project,
    packs: projectPacks(deps.packs, project),
    mentions: group,
  };
  const attemptWorstCase =
    llm.provider.billedCallsPerRequest *
    llmCostUsd(llm, {
      inputTokens: estimateInputBytes(input) + PROVIDER_OVERHEAD_TOKENS,
      outputTokens: deps.config.LLM_MAX_OUTPUT_TOKENS,
    });
  let reservation: BudgetReservation;
  try {
    reservation = await context.budget.reserve({
      worstCaseUsd: CLASSIFY_ATTEMPTS * attemptWorstCase,
      queryKey: BUDGET_QUERY_KEY,
      operation: 'llm-classify',
    });
  } catch (error) {
    if (!(error instanceof BudgetExceededError)) throw error;
    deps.logger.warn(
      { jobId: context.jobId, projectId: project.id },
      'LLM budget exhausted; mentions left unclassified',
    );
    return {
      exhausted: true,
      failed: [],
      labels: new Map(),
      failure: null,
      stopped: false,
    };
  }
  try {
    const result = await classifyBatch(llm.provider, input, deps.signal);
    await reservation.settle(
      result.usage === null
        ? CLASSIFY_ATTEMPTS * attemptWorstCase
        : llmCostUsd(llm, result.usage),
      result.usage === null ? 'conservative' : 'reported',
    );
    if (result.refused) {
      deps.logger.warn(
        { jobId: context.jobId, mentions: group.length },
        'LLM declined to classify',
      );
    }
    await saveClassifications(context, result.classifications);
    return {
      exhausted: false,
      failed: result.unclassified,
      labels: result.classifications,
      failure: null,
      stopped: result.stopped,
    };
  } catch (error) {
    if (!(error instanceof ClassifyBatchError)) throw error;
    const spent =
      (error.usage === null
        ? error.completedAttempts * attemptWorstCase
        : llmCostUsd(llm, error.usage)) +
      (error.definitive || refusedBeforeDispatch(error) ? 0 : attemptWorstCase);
    await reservation.closeAfterFailure(error, spent);
    if (stoppedWork(error))
      return {
        exhausted: false,
        failed: [],
        labels: new Map(),
        failure: null,
        stopped: true,
      };
    throw new ProviderOutcomeError('LLM classification failed', {
      cause: error,
      attributable: !error.definitive && !policyRefusal(error),
    });
  }
}
