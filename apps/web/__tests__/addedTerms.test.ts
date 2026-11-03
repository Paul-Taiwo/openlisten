import { describe, expect, it } from 'vitest';

import { KEYWORD_CHOICES_MAX, MANUAL_KEYWORD_GROUP } from '../lib/constants.ts';
import { addedTerms } from '../lib/setup/addedTerms.ts';
import { termRules } from '../lib/setup/termRules.ts';
import type { KeywordChoice } from '../lib/types.ts';

const manual = (term: string): KeywordChoice => ({
  term,
  group: MANUAL_KEYWORD_GROUP,
  position: null,
  kept: true,
});

describe('addedTerms', () => {
  it('adds each comma-separated term as its own keyword', () => {
    expect(
      addedTerms(
        'kuda bank, kudabank,kuda app , @joinkuda',
        [],
        termRules(null),
      ),
    ).toEqual({
      choices: ['kuda bank', 'kudabank', 'kuda app', '@joinkuda'].map(manual),
      problem: null,
    });
  });

  it('skips empty pieces and terms already in the list or repeated', () => {
    expect(
      addedTerms(
        ' , Kuda Bank,, kudabank, KUDABANK ',
        [manual('kuda bank')],
        termRules(null),
      ),
    ).toEqual({
      choices: [manual('kuda bank'), manual('kudabank')],
      problem: null,
    });
  });

  it('adds nothing when any piece is invalid', () => {
    expect(addedTerms('kudabank, @not a handle', [], termRules(null))).toEqual({
      choices: null,
      problem: 'handle',
    });
  });

  it('adds nothing when the pieces would pass the keyword limit', () => {
    const full = [...Array(KEYWORD_CHOICES_MAX - 1).keys()].map((index) =>
      manual(`term ${String(index)}`),
    );

    expect(addedTerms('one, two', full, termRules(null))).toEqual({
      choices: null,
      problem: 'full',
    });
  });
});
