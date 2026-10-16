import type { z } from 'zod';

import { buildPrompt } from './buildPrompt.ts';
import { buildSystemPrompt } from './buildSystemPrompt.ts';
import { ClassifyBatchError } from './classifyBatchError.ts';
import { MAX_ATTEMPTS } from '../constants.ts';
import { labelTable } from './labelTable.ts';
import { LlmRejectedError } from '../providers/llmRejectedError.ts';
import { classificationSchema } from '../schemas.ts';
import type {
  Classification,
  ClassifyBatchResult,
  ClassifyInput,
  LlmOutcome,
  LlmProvider,
  LlmUsage,
} from '../types.ts';

function addUsage(a: LlmUsage | null, b: LlmUsage | null): LlmUsage | null {
  return a === null || b === null
    ? null
    : {
        inputTokens: a.inputTokens + b.inputTokens,
        outputTokens: a.outputTokens + b.outputTokens,
      };
}

export async function classifyBatch(
  provider: LlmProvider,
  input: ClassifyInput,
  signal: AbortSignal,
): Promise<ClassifyBatchResult> {
  const { parents } = labelTable(input.packs);
  const schema = classificationSchema(input.packs);
  const refs = new Map(
    input.mentions.map((mention, index) => [
      `m${String(index + 1)}`,
      mention.id,
    ]),
  );
  const request = {
    system: buildSystemPrompt(input.project, input.packs),
    prompt: buildPrompt(input.mentions),
    schema,
    schemaName: 'classifications',
  };

  let usage: LlmUsage | null = { inputTokens: 0, outputTokens: 0 };
  const classifications = new Map<string, Classification>();
  let refused = false;
  let stopped = false;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    if (signal.aborted) {
      stopped = true;
      break;
    }
    let outcome: LlmOutcome<z.infer<typeof schema>>;
    try {
      outcome = await provider.complete(request);
    } catch (cause) {
      throw new ClassifyBatchError(
        usage,
        attempt - 1,
        cause instanceof LlmRejectedError,
        { cause },
      );
    }
    usage = addUsage(usage, outcome.usage);
    if (outcome.status !== 'ok') {
      if (outcome.status === 'refused') {
        refused = true;
        break;
      }
      continue;
    }
    for (const result of outcome.value.results) {
      const id = refs.get(result.ref);
      const parentLabel = parents.get(result.label);
      if (id === undefined || parentLabel === undefined) continue;
      if (classifications.has(id)) continue;
      classifications.set(id, {
        relevance: result.relevance,
        label: result.label,
        parentLabel,
        sentiment: result.sentiment,
        summary: result.summary,
        labelConfidence: null,
      });
    }
    break;
  }
  return {
    classifications,
    unclassified: input.mentions
      .map((mention) => mention.id)
      .filter((id) => !classifications.has(id)),
    usage,
    refused,
    stopped,
  };
}
