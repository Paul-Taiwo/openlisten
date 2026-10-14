import Anthropic from '@anthropic-ai/sdk';
import type { Config } from '@openlisten/core';
import OpenAI from 'openai';

import {
  DEFAULT_ANTHROPIC_MODEL,
  LLM_CHECK_TIMEOUT_MS,
  OLLAMA_PLACEHOLDER_KEY,
} from '../constants.ts';
import type { LlmCheck } from '../types.ts';
import { resolveLlm } from './resolveLlm.ts';

export async function checkLlm(
  config: Config,
  fetcher?: typeof fetch,
): Promise<LlmCheck> {
  const resolved = resolveLlm(config);
  if (resolved.status === 'disabled')
    return { status: 'missing', reason: resolved.reason };
  const send = fetcher ?? fetch;
  const common = {
    timeout: LLM_CHECK_TIMEOUT_MS,
    maxRetries: 0,
    fetch: (input: string | URL | Request, init?: RequestInit) =>
      send(input, { ...init, redirect: 'error' }),
  };
  const request =
    config.LLM_PROVIDER === 'anthropic'
      ? new Anthropic({
          ...common,
          apiKey: config.ANTHROPIC_API_KEY,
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
              : undefined,
        }).models.retrieve(resolved.setup.provider.model);
  return request.then(
    () => ({ status: 'ok' }),
    () => ({ status: 'failed' }),
  );
}
