import { xHandleSchema } from '@openlisten/core';

import {
  DISCOVERY_KINDS,
  HANDLE_PREFIX,
  HASHTAG_PREFIX,
} from '../constants.ts';
import { discoveryDraftSchema } from '../schemas.ts';
import type {
  DiscoveredTerm,
  DiscoveryInput,
  DiscoveryResult,
  LlmProvider,
} from '../types.ts';
import { buildDiscoveryPrompt } from './buildDiscoveryPrompt.ts';
import { buildDiscoverySystemPrompt } from './buildDiscoverySystemPrompt.ts';

export async function discoverKeywords(
  provider: LlmProvider,
  input: DiscoveryInput,
): Promise<DiscoveryResult> {
  const posts = new Map(
    input.posts.map((post, index) => [`p${String(index + 1)}`, post]),
  );
  const outcome = await provider.complete({
    system: buildDiscoverySystemPrompt(input.project, input.maxTerms),
    prompt: buildDiscoveryPrompt(input.posts),
    schema: discoveryDraftSchema,
    schemaName: 'keyword_discovery',
  });
  if (outcome.status !== 'ok') return { terms: null, usage: outcome.usage };
  const seen = new Set(
    input.project.keywords.map((term) => term.toLowerCase()),
  );
  const terms: DiscoveredTerm[] = [];
  for (const suggestion of outcome.value.suggestions) {
    const term = suggestion.term.trim();
    const identity = term.toLowerCase();
    if (seen.has(identity)) continue;
    if (suggestion.kind === 'hashtag' && !term.startsWith(HASHTAG_PREFIX))
      continue;
    if (
      suggestion.kind === 'handle' &&
      !(
        term.startsWith(HANDLE_PREFIX) &&
        xHandleSchema.safeParse(term.slice(HANDLE_PREFIX.length)).success
      )
    )
      continue;
    const cited = suggestion.refs.flatMap((ref) => {
      const post = posts.get(ref);
      return post === undefined ? [] : [post];
    });
    const evidence = cited
      .filter((post) => post.text.toLowerCase().includes(identity))
      .map((post) => post.id);
    if (evidence.length === 0) continue;
    seen.add(identity);
    terms.push({
      term,
      group: DISCOVERY_KINDS[suggestion.kind],
      evidence: [...new Set(evidence)],
    });
    if (terms.length === input.maxTerms) break;
  }
  return { terms, usage: outcome.usage };
}
