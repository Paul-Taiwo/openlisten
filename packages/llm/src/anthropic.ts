import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { LlmEffort } from '@openlisten/core';

import {
  isDefinitiveRejection,
  LlmRejectedError,
  parseOutput,
  type LlmProvider,
} from './provider.ts';

export const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5';
const SAME_PRICE_FALLBACK_MODELS = new Set(['claude-sonnet-5-5']);

interface AnthropicOptions {
  apiKey: string;
  model: string;
  effort: LlmEffort;
  maxTokens: number;
  timeoutMs: number;
  client?: Anthropic;
  fetch?: typeof globalThis.fetch;
}

export function createAnthropicProvider(
  options: AnthropicOptions,
): LlmProvider {
  const { model } = options;
  const client =
    options.client ??
    new Anthropic({
      apiKey: options.apiKey,
      timeout: options.timeoutMs,
      maxRetries: 0,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
  const fallbackEnabled = SAME_PRICE_FALLBACK_MODELS.has(model);
  const fallback = fallbackEnabled
    ? {
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default' as const,
      }
    : {};

  return {
    model,
    billedCallsPerRequest: fallbackEnabled ? 2 : 1,
    async complete(request) {
      const message = await client.beta.messages
        .create({
          model,
          max_tokens: options.maxTokens,
          ...fallback,
          output_config: {
            effort: options.effort,
            format: betaZodOutputFormat(request.schema),
          },
          system: request.system,
          messages: [{ role: 'user', content: request.prompt }],
        })
        .catch((error: unknown) => {
          if (
            error instanceof Anthropic.APIError &&
            isDefinitiveRejection(error.status)
          ) {
            throw new LlmRejectedError(error.status, { cause: error });
          }
          throw error;
        });
      const attempts = (message.usage.iterations ?? []).filter(
        (entry) =>
          entry.type === 'message' || entry.type === 'fallback_message',
      );
      const billed = attempts.length > 0 ? attempts : [message.usage];
      const usage = {
        inputTokens: billed.reduce(
          (total, entry) =>
            total +
            entry.input_tokens +
            (entry.cache_creation_input_tokens ?? 0) +
            (entry.cache_read_input_tokens ?? 0),
          0,
        ),
        outputTokens: billed.reduce(
          (total, entry) => total + entry.output_tokens,
          0,
        ),
      };
      if (message.stop_reason === 'refusal')
        return { status: 'refused', usage };
      if (message.stop_reason !== 'end_turn')
        return { status: 'invalid', usage };
      const text = message.content
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('');
      return parseOutput(text, request.schema, usage);
    },
  };
}
