import { KEYWORD_TERM_SEPARATOR, MANUAL_KEYWORD_GROUP } from '../constants.ts';
import type { KeywordChoice, TermAddition, TermRules } from '../types.ts';
import { termProblem } from './termProblem.ts';

export function addedTerms(
  input: string,
  choices: KeywordChoice[],
  rules: TermRules,
): TermAddition {
  let next = choices;
  for (const piece of input.split(KEYWORD_TERM_SEPARATOR)) {
    const term = piece.trim();
    const known = next.some(
      (choice) => choice.term.toLowerCase() === term.toLowerCase(),
    );
    if (term === '' || known) continue;

    const problem = termProblem(term, next, rules);
    if (problem !== null) return { choices: null, problem };

    next = [
      ...next,
      { term, group: MANUAL_KEYWORD_GROUP, position: null, kept: true },
    ];
  }

  return { choices: next, problem: null };
}
