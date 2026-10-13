import { describe, expect, it } from 'vitest';

import { rawMentionSchema } from '../src/schemas.ts';

const mention = {
  sourceType: 'rss',
  externalId: '1',
  author: null,
  text: 'text',
  createdAt: new Date(),
};

describe('rawMentionSchema', () => {
  it.each(['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd'])(
    'rejects %s links',
    (url) => {
      expect(rawMentionSchema.safeParse({ ...mention, url }).success).toBe(
        false,
      );
    },
  );

  it('accepts https links', () => {
    expect(
      rawMentionSchema.safeParse({ ...mention, url: 'https://example.com/a' })
        .success,
    ).toBe(true);
  });
});
