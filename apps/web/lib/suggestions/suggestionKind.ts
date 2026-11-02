import type { KeywordGroup } from '@openlisten/core';

import { HASHTAG_PREFIX, SUGGESTION_KIND_NAMES } from '../constants.ts';

export function suggestionKind(term: string, group: KeywordGroup): string {
  return group === 'brand' && term.startsWith(HASHTAG_PREFIX)
    ? 'Hashtag'
    : SUGGESTION_KIND_NAMES[group];
}
