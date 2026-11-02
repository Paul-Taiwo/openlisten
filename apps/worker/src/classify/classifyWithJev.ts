import {
  BudgetExceededError,
  projectPacks,
  refusedBeforeDispatch,
  stoppedWork,
  policyRefusal,
  type BudgetReservation,
} from '@openlisten/core';
import {
  buildJevQuestions,
  LlmRejectedError,
  PROVIDER_OVERHEAD_TOKENS,
  TOKENS_PER_MTOK,
  type Classification,
  type JevSetup,
} from '@openlisten/llm';

import { JEV_QUERY_KEY } from '../constants.ts';
import { ProviderOutcomeError } from '../execution/providerOutcomeError.ts';
import type {
  ClassifyContext,
  GroupOutcome,
  PendingMention,
} from '../types.ts';
import { saveClassifications } from './saveClassifications.ts';

export async function classifyWithJev(
  context: ClassifyContext,
  jev: JevSetup,
  group: PendingMention[],
): Promise<GroupOutcome> {
  const { deps, project } = context;
  const packs = projectPacks(deps.packs, project);
  const questions = buildJevQuestions(packs);
  const questionBytes = Buffer.byteLength(JSON.stringify(questions));
  const questionCount = Object.keys(questions).length;
  const usd = (tokens: number) => (tokens * jev.pricePerMtok) / TOKENS_PER_MTOK;
  const worstFor = (mention: PendingMention) =>
    usd(
      (Buffer.byteLength(
        JSON.stringify({ product: project, post: mention.text }),
      ) +
        questionBytes) *
        questionCount +
        PROVIDER_OVERHEAD_TOKENS,
    );
  let reservation: BudgetReservation;
  try {
    reservation = await context.budget.reserve({
      worstCaseUsd: group.reduce(
        (total, mention) => total + worstFor(mention),
        0,
      ),
      queryKey: JEV_QUERY_KEY,
      operation: 'jev-classify',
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

  const settled: PromiseSettledResult<{
    id: string;
    classification: Classification;
    tokens: number;
  }>[] = [];
  let stopped = false;
  for (let index = 0; index < group.length; index += jev.concurrency) {
    if (deps.signal.aborted) {
      stopped = true;
      break;
    }
    settled.push(
      ...(await Promise.allSettled(
        group.slice(index, index + jev.concurrency).map(async (mention) => {
          const result = await jev.classifier.classify({
            project,
            packs,
            text: mention.text,
          });
          return {
            id: mention.id,
            classification: result.classification,
            tokens: result.inputTokens,
          };
        }),
      )),
    );
  }

  const labels = new Map<string, Classification>();
  const failed: string[] = [];
  let spent = 0;
  let firstFailure: unknown = null;
  let attributable = false;
  settled.forEach((outcome, index) => {
    if (outcome.status === 'fulfilled') {
      labels.set(outcome.value.id, outcome.value.classification);
      spent += usd(outcome.value.tokens);
      return;
    }
    const mention = group[index];
    if (mention === undefined) return;
    if (stoppedWork(outcome.reason)) {
      stopped = true;
      return;
    }
    firstFailure ??= outcome.reason;
    failed.push(mention.id);
    if (
      !(outcome.reason instanceof LlmRejectedError) &&
      !refusedBeforeDispatch(outcome.reason)
    ) {
      spent += worstFor(mention);
      if (!policyRefusal(outcome.reason)) attributable = true;
    }
  });
  if (firstFailure !== null)
    await reservation.closeAfterFailure(firstFailure, spent);
  else if (spent === 0) await reservation.release();
  else await reservation.settle(spent, 'reported');
  await saveClassifications(context, labels, false);
  return {
    exhausted: false,
    stopped,
    failed,
    labels,
    failure:
      failed.length === 0
        ? null
        : new ProviderOutcomeError('Jev could not classify every mention', {
            cause: firstFailure,
            attributable,
          }),
  };
}
