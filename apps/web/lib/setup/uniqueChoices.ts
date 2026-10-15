import type { KeywordChoice } from '../types.ts';

export function uniqueChoices(choices: KeywordChoice[]): KeywordChoice[] {
  return [
    ...new Map(
      choices.map((choice) => [choice.term.toLowerCase(), choice]),
    ).values(),
  ];
}
