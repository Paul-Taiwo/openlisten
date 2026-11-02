import { SOURCE_NAMES, SOURCE_TYPES } from '../constants.ts';
import { plural } from '../format/plural.ts';
import type { SuggestionCard } from '../types.ts';

export function suggestionReason(card: SuggestionCard): string {
  if (card.evidenceCount === 0) return 'No source mentions recorded.';
  const names = SOURCE_TYPES.filter((type) => card.sources.includes(type)).map(
    (type) => SOURCE_NAMES[type],
  );
  const last = names.at(-1);
  const where =
    names.length < 2 || last === undefined
      ? names.join('')
      : `${names.slice(0, -1).join(', ')} and ${last}`;
  return `Seen in ${plural(card.evidenceCount, 'relevant post', 'relevant posts')}${where === '' ? '' : ` on ${where}`}.`;
}
