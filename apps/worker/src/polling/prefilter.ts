import type { RawMention } from '@openlisten/core';
import { keywordMatcher } from '@openlisten/sources';

export function prefilter(
  candidates: RawMention[],
  keywords: string[],
  negativeKeywords: string[],
): RawMention[] {
  const wanted = keywordMatcher(keywords);
  const unwanted = keywordMatcher(negativeKeywords);
  return candidates.filter(
    (mention) => wanted(mention.text) && !unwanted(mention.text),
  );
}
