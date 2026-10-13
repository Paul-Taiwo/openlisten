import OpenAI from 'openai';
import { zodResponseFormat } from 'openai/helpers/zod';

import {
  isDefinitiveRejection,
  LlmRejectedError,
  parseOutput,
  type LlmProvider,
} from './provider.ts';

const OLLAMA_PLACEHOLDER_KEY = 'ollama';

interface OpenAiOptions {
  kind: 'openai' | 'ollama';
  model: string;
  maxTokens: number;
  timeoutMs: number;
  apiKey?: string;
  baseURL?: string;
  client?: OpenAI;
  fetch?: typeof globalThis.fetch;
}

export function createOpenAiProvider(options: OpenAiOptions): LlmProvider {
  const { model } = options;
  const client =
    options.client ??
    new OpenAI({
      apiKey: options.apiKey ?? OLLAMA_PLACEHOLDER_KEY,
      timeout: options.timeoutMs,
      maxRetries: 0,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.baseURL === undefined ? {} : { baseURL: options.baseURL }),
    });
  const limit =
    options.kind === 'openai'
      ? { max_completion_tokens: options.maxTokens }
      : { max_tokens: options.maxTokens };

  return {
    model,
    billedCallsPerRequest: 1,
    async complete(request) {
      const completion = await client.chat.completions
        .create({
          model,
          ...limit,
          response_format: zodResponseFormat(
            request.schema,
            request.schemaName,
          ),
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.prompt },
          ],
        })
        .catch((error: unknown) => {
          if (
            error instanceof OpenAI.APIError &&
            isDefinitiveRejection(error.status)
          ) {
            throw new LlmRejectedError(error.status, { cause: error });
          }
          throw error;
        });
      const usage =
        completion.usage === undefined
          ? null
          : {
              inputTokens: completion.usage.prompt_tokens,
              outputTokens: completion.usage.completion_tokens,
            };
      const [choice] = completion.choices;
      if (choice?.message.refusal) return { status: 'refused', usage };
      if (choice?.finish_reason !== 'stop' || !choice.message.content) {
        return { status: 'invalid', usage };
      }
      return parseOutput(choice.message.content, request.schema, usage);
    },
  };
}
