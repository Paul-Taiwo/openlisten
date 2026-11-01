import { describe, expect, it } from 'vitest';

import {
  accountEmailSchema,
  configSchema,
  rawMentionSchema,
  systemEmailSchema,
} from '../src/schemas.ts';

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

describe('email addresses that reach nodemailer', () => {
  const boundaries = [
    ['BRIEF_FROM', configSchema.shape.BRIEF_FROM],
    ['BRIEF_TO', configSchema.shape.BRIEF_TO],
    ['system email from', systemEmailSchema.shape.from],
    ['account email', accountEmailSchema],
  ] as const;

  it.each(
    boundaries.flatMap(([name, schema]) =>
      [
        'Victim (x(y) <evil@evil.com>) <v@victim.com>',
        'G: (a; <evil@evil.com>) <v@victim.com>;',
        'G: "a;" "<evil@evil.com>" <v@victim.com>;',
        '<"a@evil.com>"@good.com>',
        '"a@evil.com>"@good.com',
      ].map((address) => ({ name, schema, address })),
    ),
  )(
    '$name rejects the addressparser smuggling input $address',
    ({ schema, address }) => {
      expect(schema.safeParse(address).success).toBe(false);
    },
  );

  it.each(boundaries)('%s accepts a plain address', (...[, schema]) => {
    expect(schema.safeParse('team@zuripay.example').success).toBe(true);
  });
});
