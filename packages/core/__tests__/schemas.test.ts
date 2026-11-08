import postgres from 'postgres';
import { describe, expect, it } from 'vitest';

import { MENTION_TEXT_MAX_LENGTH } from '../src/constants.ts';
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

  it('rejects text over the maximum length', () => {
    const url = 'https://example.com/a';
    const text = 'a'.repeat(MENTION_TEXT_MAX_LENGTH);
    expect(rawMentionSchema.safeParse({ ...mention, url, text }).success).toBe(
      true,
    );
    expect(
      rawMentionSchema.safeParse({ ...mention, url, text: `${text}a` }).success,
    ).toBe(false);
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

describe('infrastructure URLs', () => {
  it.each([
    'postgres://openlisten:secret@postgres:5432/openlisten',
    'postgresql://user:p%40ss@db.example.test:5432/openlisten?sslmode=verify-full',
    'postgres://user:pass@db.example.test/openlisten?sslmode=disable',
  ])('accepts the database URL %s', (url) => {
    expect(configSchema.shape.DATABASE_URL.safeParse(url).success).toBe(true);
  });

  it.each([
    'postgres://user:pass@db.example.test/openlisten?sslmode=require',
    'postgres://user:pass@db.example.test/openlisten?sslmode=prefer',
    'postgres://user:pass@db.example.test/openlisten?sslmode=allow',
    'postgres://user:pass@db.example.test/openlisten?ssl=require',
    'postgres://user:pass@db.example.test/openlisten?sslmode=verify-full&sslmode=require',
    'postgres://user:pass@db.example.test/openlisten?ssl=verify-full&ssl=require',
    'postgres://user:pass@db.example.test/openlisten?sslmode=verify-full&sslmode=disable',
    'postgres://user:pass@db.example.test/openlisten?sslmode=verify-full&ssl=require',
    'mysql://user:pass@db.example.test/openlisten',
    'https://db.example.test/openlisten',
  ])('refuses the database URL %s', (url) => {
    expect(configSchema.shape.DATABASE_URL.safeParse(url).success).toBe(false);
  });

  it.each(['redis://redis:6379', 'rediss://cache.example.test:6380/2'])(
    'accepts the Redis URL %s',
    (url) => {
      expect(configSchema.shape.REDIS_URL.safeParse(url).success).toBe(true);
    },
  );

  it.each([
    'https://cache.example.test',
    'redis+sentinel://cache.example.test',
    'rediss://cache.example.test:6380?tls=',
    'rediss://cache.example.test:6380?tls=true',
    'redis://cache.example.test:6379?tls=true',
  ])('refuses the Redis URL %s', (url) => {
    expect(configSchema.shape.REDIS_URL.safeParse(url).success).toBe(false);
  });
});

describe('the database URL the Postgres client actually uses', () => {
  it('keeps full certificate checks for an accepted verify-full URL', async () => {
    const url =
      'postgres://user:pass@db.example.test/openlisten?sslmode=verify-full';
    expect(configSchema.shape.DATABASE_URL.safeParse(url).success).toBe(true);
    const client = postgres(url);
    expect(client.options.ssl).toBe('verify-full');
    await client.end();
  });
});
