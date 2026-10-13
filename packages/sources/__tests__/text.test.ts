import { describe, expect, it } from 'vitest';

import { keywordMatcher } from '../src/text/keywordMatcher.ts';
import { plainText } from '../src/text/plainText.ts';

describe('keywordMatcher', () => {
  const matches = keywordMatcher(['Rust', '@moniepoint', 'C++', 'monie point']);

  it('matches whole words case-insensitively', () => {
    expect(matches('Rewriting it in rust')).toBe(true);
    expect(matches('I do not trust it')).toBe(false);
    expect(matches('rusty tools')).toBe(false);
  });

  it('matches handles, symbols and phrases', () => {
    expect(matches('cc @MoniePoint please fix')).toBe(true);
    expect(matches('modern C++ guide')).toBe(true);
    expect(matches('monie point don debit me')).toBe(true);
  });

  it('matches nothing without keywords', () => {
    expect(keywordMatcher(['', '  '])('anything')).toBe(false);
  });
});

describe('plainText', () => {
  it('removes tags and decodes entities', () => {
    expect(plainText('<p>a &amp; b</p><p>x&#x2F;y</p>')).toBe('a & b x/y');
  });
});
