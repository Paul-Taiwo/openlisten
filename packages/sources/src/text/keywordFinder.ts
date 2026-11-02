import { REGEX_SPECIALS } from '../constants.ts';

export function keywordFinder(keywords: string[]): (text: string) => string[] {
  const terms = [
    ...new Set(keywords.map((term) => term.trim()).filter(Boolean)),
  ];
  if (terms.length === 0) return () => [];
  const byLowercase = new Map(terms.map((term) => [term.toLowerCase(), term]));
  const alternatives = terms
    .map((term) => term.replace(REGEX_SPECIALS, '\\$&'))
    .join('|');
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`,
    'giu',
  );
  return (text) => [
    ...new Set(
      [...text.matchAll(pattern)].flatMap(([found]) => {
        const term = byLowercase.get(found.toLowerCase());
        return term === undefined ? [] : [term];
      }),
    ),
  ];
}
