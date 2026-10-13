import { describe, expect, it } from 'vitest';

import { contentHash } from '../src/mentions/contentHash.ts';

describe('contentHash', () => {
  it('matches copies that differ only in case, spacing and links', () => {
    expect(contentHash('Una no go refund?  https://t.co/abc')).toBe(
      contentHash('una no go refund? https://t.co/xyz'),
    );
  });

  it('keeps different texts apart', () => {
    expect(contentHash('debit me twice')).not.toBe(
      contentHash('debit me once'),
    );
  });

  it('does not treat every link-only post as the same text', () => {
    expect(contentHash('https://example.com/a')).not.toBe(
      contentHash('https://example.com/b'),
    );
  });
});
