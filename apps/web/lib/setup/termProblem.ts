import { HANDLE_PREFIX, KEYWORD_CHOICES_MAX } from '../constants.ts';
import type { KeywordChoice, KeywordTermProblem, TermRules } from '../types.ts';

export function termProblem(
  term: string,
  choices: KeywordChoice[],
  rules: TermRules,
): KeywordTermProblem | null {
  if (choices.length >= KEYWORD_CHOICES_MAX) return 'full';
  if (!new RegExp(rules.termPattern).test(term)) return 'invalid';
  if (
    term.startsWith(HANDLE_PREFIX) &&
    !new RegExp(rules.handlePattern).test(term)
  )
    return 'handle';
  return null;
}
