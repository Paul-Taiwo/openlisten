import { describe, expect, it } from 'vitest';

import { highlightParts } from '../lib/feed/highlightParts.ts';

describe('highlightParts', () => {
  it('marks whole-word keyword matches and keeps the original casing', () => {
    expect(
      highlightParts('ZURIPAY transfers? zuripay transfer', [
        'Zuripay',
        'transfer',
      ]),
    ).toEqual([
      { text: 'ZURIPAY', match: true },
      { text: ' transfers? ', match: false },
      { text: 'zuripay', match: true },
      { text: ' ', match: false },
      { text: 'transfer', match: true },
    ]);
  });

  it('treats keywords as text, not patterns', () => {
    expect(highlightParts('C++ and C', ['C++', '.*'])).toEqual([
      { text: 'C++', match: true },
      { text: ' and C', match: false },
    ]);
  });
});
