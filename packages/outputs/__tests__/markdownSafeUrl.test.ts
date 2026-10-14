import { describe, expect, it } from 'vitest';

import { markdownSafeUrl } from '../src/text/markdownSafeUrl.ts';

describe('markdownSafeUrl', () => {
  it('keeps an IPv6 host while neutralizing Markdown in the path', () => {
    const original = 'http://[2001:db8::1]/posts/[title](target)';
    const rendered = markdownSafeUrl(original);
    expect(new URL(rendered).hostname).toBe(new URL(original).hostname);
    expect(rendered).not.toContain('[title](');
  });
});
