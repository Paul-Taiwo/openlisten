import type { Config } from '@openlisten/core';

import {
  createAnthropicProvider,
  DEFAULT_ANTHROPIC_MODEL,
} from './anthropic.ts';
import { createOpenAiProvider } from './openai.ts';
import type { LlmProvider } from './provider.ts';

export interface LlmSetup {
  provider: LlmProvider;
  priceInputPerMtok: number;
  priceOutputPerMtok: number;
}

export type ResolvedLlm =
  { status: 'ready'; setup: LlmSetup } | { status: 'disabled'; reason: string };

export function resolveLlm(config: Config): ResolvedLlm {
  const common = {
    maxTokens: config.LLM_MAX_OUTPUT_TOKENS,
    timeoutMs: config.LLM_REQUEST_TIMEOUT_MS,
  };
  const paidPrices =
    config.LLM_PRICE_INPUT_PER_MTOK === undefined ||
    config.LLM_PRICE_OUTPUT_PER_MTOK === undefined
      ? null
      : {
          priceInputPerMtok: config.LLM_PRICE_INPUT_PER_MTOK,
          priceOutputPerMtok: config.LLM_PRICE_OUTPUT_PER_MTOK,
        };
  const missingPrices =
    'Set LLM_PRICE_INPUT_PER_MTOK and LLM_PRICE_OUTPUT_PER_MTOK so LLM spend can be capped';

  switch (config.LLM_PROVIDER) {
    case 'anthropic':
      if (config.ANTHROPIC_API_KEY === undefined) {
        return { status: 'disabled', reason: 'ANTHROPIC_API_KEY is not set' };
      }
      if (paidPrices === null)
        return { status: 'disabled', reason: missingPrices };
      return {
        status: 'ready',
        setup: {
          ...paidPrices,
          provider: createAnthropicProvider({
            ...common,
            apiKey: config.ANTHROPIC_API_KEY,
            model: config.LLM_MODEL ?? DEFAULT_ANTHROPIC_MODEL,
            effort: config.LLM_EFFORT,
          }),
        },
      };
    case 'openai':
      if (config.OPENAI_API_KEY === undefined) {
        return { status: 'disabled', reason: 'OPENAI_API_KEY is not set' };
      }
      if (config.LLM_MODEL === undefined) {
        return { status: 'disabled', reason: 'LLM_MODEL is not set' };
      }
      if (paidPrices === null)
        return { status: 'disabled', reason: missingPrices };
      return {
        status: 'ready',
        setup: {
          ...paidPrices,
          provider: createOpenAiProvider({
            ...common,
            kind: 'openai',
            apiKey: config.OPENAI_API_KEY,
            model: config.LLM_MODEL,
          }),
        },
      };
    case 'ollama':
      if (config.LLM_MODEL === undefined) {
        return { status: 'disabled', reason: 'LLM_MODEL is not set' };
      }
      return {
        status: 'ready',
        setup: {
          priceInputPerMtok: config.LLM_PRICE_INPUT_PER_MTOK ?? 0,
          priceOutputPerMtok: config.LLM_PRICE_OUTPUT_PER_MTOK ?? 0,
          provider: createOpenAiProvider({
            ...common,
            kind: 'ollama',
            baseURL: config.OLLAMA_BASE_URL,
            model: config.LLM_MODEL,
          }),
        },
      };
  }
}
