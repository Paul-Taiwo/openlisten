import { describe, expect, it } from 'vitest';

import { sectionRoot } from '../lib/shell/sectionRoot.ts';

describe('sectionRoot', () => {
  it.each([
    ['/settings/route', '/settings'],
    ['/settings/keywords', '/settings'],
    ['/settings', '/settings'],
    ['/briefs/2026-10-14', '/briefs'],
    ['/budget', '/budget'],
    ['/suggestions', '/suggestions'],
    ['/setup', '/'],
    ['/account', '/account'],
    ['/', '/'],
  ])('sends a switch from %s to %s', (from, to) => {
    expect(sectionRoot(from)).toBe(to);
  });
});
