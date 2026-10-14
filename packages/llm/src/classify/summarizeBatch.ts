import { summariesSchema } from '../schemas.ts';
import type { LlmProvider, SummarizeInput, SummarizeResult } from '../types.ts';
import { buildPrompt } from './buildPrompt.ts';
import { buildSummarySystemPrompt } from './buildSummarySystemPrompt.ts';

export async function summarizeBatch(
  provider: LlmProvider,
  input: SummarizeInput,
): Promise<SummarizeResult> {
  const refs = new Map(
    input.mentions.map((mention, index) => [
      `m${String(index + 1)}`,
      mention.id,
    ]),
  );
  const outcome = await provider.complete({
    system: buildSummarySystemPrompt(input.project),
    prompt: buildPrompt(input.mentions),
    schema: summariesSchema,
    schemaName: 'summaries',
  });
  const summaries = new Map<string, string>();
  if (outcome.status === 'ok') {
    for (const result of outcome.value.results) {
      const id = refs.get(result.ref);
      if (id !== undefined && !summaries.has(id))
        summaries.set(id, result.summary);
    }
  }
  return { summaries, usage: outcome.usage };
}
