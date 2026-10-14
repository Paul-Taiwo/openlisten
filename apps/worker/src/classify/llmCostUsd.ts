import type { LlmSetup, LlmUsage } from '@openlisten/llm';

import { TOKENS_PER_MTOK } from '../constants.ts';

export function llmCostUsd(llm: LlmSetup, usage: LlmUsage): number {
  return (
    (usage.inputTokens * llm.priceInputPerMtok +
      usage.outputTokens * llm.priceOutputPerMtok) /
    TOKENS_PER_MTOK
  );
}
