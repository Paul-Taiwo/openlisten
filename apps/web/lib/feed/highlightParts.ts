const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g;

export function highlightParts(
  text: string,
  keywords: string[],
): { text: string; match: boolean }[] {
  const terms = keywords.filter((term) => term.trim() !== '');
  if (terms.length === 0) return [{ text, match: false }];
  const alternatives = terms
    .map((term) => term.replace(REGEX_SPECIALS, '\\$&'))
    .join('|');
  const pattern = new RegExp(
    `((?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}]))`,
    'iu',
  );
  return text
    .split(pattern)
    .map((part, index) => ({ text: part, match: index % 2 === 1 }))
    .filter((part) => part.text !== '');
}
