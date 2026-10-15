import { describe, expect, it } from 'vitest';

import { accountLinkToken } from '../lib/accounts/accountLinkToken.ts';

describe('account link fragments', () => {
  it('extracts one fragment token without accepting duplicate parameters or changing its value', () => {
    const token = 'a'.repeat(43);
    expect(accountLinkToken(`#token=${token}`)).toBe(token);
    expect(accountLinkToken('#token=short')).toBe('short');
    expect(accountLinkToken(`#token=${token}%20`)).toBe(`${token} `);
    for (const fragment of [
      '',
      `#token=${token}&token=${token}`,
      '#email=owner@example.test',
    ]) {
      expect(accountLinkToken(fragment)).toBeNull();
    }
  });
});
