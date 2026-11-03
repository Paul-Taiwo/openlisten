import { DEFAULT_PLAN_LIMITS } from '@openlisten/core';
import { describe, expect, it } from 'vitest';

import { overKeywordLimit } from '../lib/plans/overKeywordLimit.ts';

const plan = { ...DEFAULT_PLAN_LIMITS.free, maxKeywords: 2 };

describe('overKeywordLimit', () => {
  it('never limits an unlimited workspace', () => {
    expect(overKeywordLimit(null, ['a', 'b', 'c'])).toBe(false);
  });

  it('allows a list within the limit', () => {
    expect(overKeywordLimit(plan, ['a', 'b'])).toBe(false);
  });

  it('refuses a new list over the limit', () => {
    expect(overKeywordLimit(plan, ['a', 'b', 'c'])).toBe(true);
  });

  it('lets an over-limit list shrink or stay the same', () => {
    const current = ['a', 'b', 'c', 'd'];
    expect(overKeywordLimit(plan, ['a', 'B', 'c'], current)).toBe(false);
    expect(overKeywordLimit(plan, current, current)).toBe(false);
  });

  it('refuses swapping in a new term while over the limit', () => {
    expect(overKeywordLimit(plan, ['a', 'b', 'e'], ['a', 'b', 'c'])).toBe(true);
  });
});
