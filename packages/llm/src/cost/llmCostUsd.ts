import { TOKENS_PER_MTOK } from '../constants.ts';
import type { LlmSetup, LlmUsage } from '../types.ts';

export function llmCostUsd(llm: LlmSetup, usage: LlmUsage): number {
  return (
    (usage.inputTokens * llm.priceInputPerMtok +
      usage.outputTokens * llm.priceOutputPerMtok) /
    TOKENS_PER_MTOK
  );
}
