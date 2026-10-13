import { REGEX_SPECIALS } from '../constants.ts';

export function keywordMatcher(keywords: string[]): (text: string) => boolean {
  const terms = [
    ...new Set(keywords.map((term) => term.trim()).filter(Boolean)),
  ];
  if (terms.length === 0) return () => false;
  const alternatives = terms
    .map((term) => term.replace(REGEX_SPECIALS, '\\$&'))
    .join('|');
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`,
    'iu',
  );
  return (text) => pattern.test(text);
}
