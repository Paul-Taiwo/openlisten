import type { KeywordGroup } from '@openlisten/core';

import { HANDLE_GROUPS, HANDLE_PREFIX } from '../constants.ts';
import { handleTerm } from './handleTerm.ts';

export function usableTerm(term: string, group: KeywordGroup): boolean {
  if (!term.startsWith(HANDLE_PREFIX) && !HANDLE_GROUPS.includes(group))
    return true;
  return handleTerm(term) !== null;
}
