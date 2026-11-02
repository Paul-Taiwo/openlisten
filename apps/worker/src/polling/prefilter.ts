import type { RawMention } from '@openlisten/core';
import { keywordFinder, keywordMatcher } from '@openlisten/sources';

import type { MatchedMention } from '../types.ts';

export function prefilter(
  candidates: RawMention[],
  keywords: string[],
  negativeKeywords: string[],
): MatchedMention[] {
  const find = keywordFinder(keywords);
  const unwanted = keywordMatcher(negativeKeywords);
  return candidates.flatMap((mention) => {
    const matchedKeywords = find(mention.text);
    return matchedKeywords.length > 0 && !unwanted(mention.text)
      ? [{ mention, matchedKeywords }]
      : [];
  });
}
