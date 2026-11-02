import { NOT_LISTENED_GROUPS } from '../constants.ts';
import type { KeywordChoice } from '../types.ts';

export function isListeningTerm(choice: KeywordChoice): boolean {
  return choice.kept && !NOT_LISTENED_GROUPS.includes(choice.group);
}
