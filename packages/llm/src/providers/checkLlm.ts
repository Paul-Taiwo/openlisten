import Anthropic from '@anthropic-ai/sdk';
import {
  refusalOutcome,
  type Config,
  type OutboundFetch,
} from '@openlisten/core';
import OpenAI from 'openai';

import {
  ANTHROPIC_API_URL,
  DEFAULT_ANTHROPIC_MODEL,
  LLM_CHECK_TIMEOUT_MS,
  OLLAMA_PLACEHOLDER_KEY,
  OPENAI_API_URL,
} from '../constants.ts';
import type { LlmCheck } from '../types.ts';
import { resolveLlm } from './resolveLlm.ts';

export async function checkLlm(
  config: Config,
  fetcher: OutboundFetch,
): Promise<LlmCheck> {
  const resolved = resolveLlm(config, fetcher);
  if (resolved.status === 'disabled')
    return { status: 'missing', reason: resolved.reason };
  const common = {
    timeout: LLM_CHECK_TIMEOUT_MS,
    maxRetries: 0,
    fetch: (input: string | URL | Request, init?: RequestInit) =>
      fetcher(input, { ...init, redirect: 'error' }),
  };
  const request =
    config.LLM_PROVIDER === 'anthropic'
      ? new Anthropic({
          ...common,
          apiKey: config.ANTHROPIC_API_KEY,
          baseURL: ANTHROPIC_API_URL,
        }).models.retrieve(config.LLM_MODEL ?? DEFAULT_ANTHROPIC_MODEL)
      : new OpenAI({
          ...common,
          apiKey:
            config.LLM_PROVIDER === 'openai'
              ? config.OPENAI_API_KEY
              : OLLAMA_PLACEHOLDER_KEY,
          baseURL:
            config.LLM_PROVIDER === 'ollama'
              ? config.OLLAMA_BASE_URL
              : OPENAI_API_URL,
        }).models.retrieve(resolved.setup.provider.model);
  return request.then(
    () => ({ status: 'ok' }),
    (error: unknown) => ({
      status: refusalOutcome(error) ?? 'failed',
    }),
  );
}
