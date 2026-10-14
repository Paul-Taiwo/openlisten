import { keywordDraftSchema } from '../schemas.ts';
import type { LlmProvider, SuggestInput, SuggestResult } from '../types.ts';
import { buildSuggestPrompt } from './buildSuggestPrompt.ts';
import { buildSuggestSystemPrompt } from './buildSuggestSystemPrompt.ts';

export async function suggestKeywords(
  provider: LlmProvider,
  input: SuggestInput,
): Promise<SuggestResult> {
  const outcome = await provider.complete({
    system: buildSuggestSystemPrompt(),
    prompt: buildSuggestPrompt(input),
    schema: keywordDraftSchema,
    schemaName: 'keywords',
  });
  if (outcome.status !== 'ok')
    return { suggestions: null, usage: outcome.usage };
  const seen = new Set<string>();
  return {
    suggestions: outcome.value.suggestions.filter(({ term }) => {
      const key = term.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
    usage: outcome.usage,
  };
}
