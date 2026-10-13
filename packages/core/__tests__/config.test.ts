import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config.ts';

describe('loadConfig', () => {
  it('names every missing variable', () => {
    expect(() => loadConfig({})).toThrow(
      'Invalid configuration: DATABASE_URL is missing, REDIS_URL is missing',
    );
  });

  it('does not print the value of an invalid variable', () => {
    const secret = 'not-a-url-with-password-hunter2';
    expect(() =>
      loadConfig({ DATABASE_URL: secret, REDIS_URL: 'redis://localhost:6379' }),
    ).toThrow(/^Invalid configuration: DATABASE_URL is not a valid URL$/);
  });

  it('returns the parsed values', () => {
    expect(
      loadConfig({
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        REDIS_URL: 'redis://localhost:6379',
      }),
    ).toEqual({
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      REDIS_URL: 'redis://localhost:6379',
    });
  });
});
