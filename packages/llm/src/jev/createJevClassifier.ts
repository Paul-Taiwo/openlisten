import { CORE_LABELS, RELEVANCE_MAX } from '@openlisten/core';
import { APIError, TypeSafeClient } from '@typesafe-ai/sdk';

import { JEV_RELEVANCE_LEVELS, TYPESAFE_API_URL } from '../constants.ts';
import { isDefinitiveRejection } from '../providers/isDefinitiveRejection.ts';
import { LlmRejectedError } from '../providers/llmRejectedError.ts';
import { jevResponseSchema } from '../schemas.ts';
import { labelTable } from '../classify/labelTable.ts';
import type { JevClassifier, JevOptions } from '../types.ts';
import { buildJevQuestions } from './buildJevQuestions.ts';

const coreLabels = new Set<string>(CORE_LABELS);

export function createJevClassifier(options: JevOptions): JevClassifier {
  const client = new TypeSafeClient({
    apiKey: options.apiKey,
    defaultModel: options.model,
    timeout: options.timeoutMs,
    retry: { maxRetries: 0 },
    logLevel: 'warn',
    fetch: options.fetch,
    baseURL: TYPESAFE_API_URL,
  });

  return {
    model: options.model,
    async classify(input) {
      const response = await client
        .systemOne({
          state: { product: input.project, post: input.text },
          questions: buildJevQuestions(input.packs),
        })
        .catch((error: unknown) => {
          if (
            error instanceof APIError &&
            isDefinitiveRejection(error.status)
          ) {
            throw new LlmRejectedError(error.status, { cause: error });
          }
          throw error;
        });
      const parsed = jevResponseSchema(input.packs).safeParse(response);
      if (!parsed.success) {
        throw new Error('Jev answered outside the requested options', {
          cause: parsed.error,
        });
      }
      const { label, sentiment, relevance } = parsed.data.answers;
      const parentLabel = labelTable(input.packs).parents.get(label.choice);
      if (parentLabel === undefined) {
        throw new Error('Jev answered outside the requested options');
      }
      const fallBack =
        label.confidence < options.minLabelConfidence &&
        !coreLabels.has(label.choice);
      return {
        classification: {
          label: fallBack ? parentLabel : label.choice,
          parentLabel,
          labelConfidence: label.confidence,
          sentiment: sentiment.choice,
          relevance: Math.round(
            (relevance.score / (JEV_RELEVANCE_LEVELS.length - 1)) *
              RELEVANCE_MAX,
          ),
          summary: null,
        },
        inputTokens: parsed.data.usage.input_tokens,
      };
    },
  };
}
