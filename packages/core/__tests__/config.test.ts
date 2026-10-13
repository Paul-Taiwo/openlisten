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
      HN_HITS_PER_PAGE: 100,
      HN_REQUEST_TIMEOUT_MS: 10_000,
      HN_INITIAL_LOOKBACK_HOURS: 24,
      SEARCH_OVERLAP_MINUTES: 15,
      RSS_REQUEST_TIMEOUT_MS: 10_000,
      LOBSTERS_REQUEST_TIMEOUT_MS: 10_000,
    });
  });

  it('parses Hacker News request settings from environment strings', () => {
    const config = loadConfig({
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      REDIS_URL: 'redis://localhost:6379',
      HN_HITS_PER_PAGE: '25',
      HN_REQUEST_TIMEOUT_MS: '5000',
    });
    expect(config.HN_HITS_PER_PAGE).toBe(25);
    expect(config.HN_REQUEST_TIMEOUT_MS).toBe(5000);
  });

  it.each([
    ['HN_HITS_PER_PAGE', '0'],
    ['HN_HITS_PER_PAGE', '1001'],
    ['HN_HITS_PER_PAGE', '1.5'],
    ['HN_HITS_PER_PAGE', 'private-invalid-value'],
    ['HN_REQUEST_TIMEOUT_MS', '0'],
    ['HN_REQUEST_TIMEOUT_MS', '2147483648'],
    ['HN_INITIAL_LOOKBACK_HOURS', '0'],
    ['HN_INITIAL_LOOKBACK_HOURS', '1.5'],
  ])('rejects invalid %s without exposing its value', (name, value) => {
    const parse = () =>
      loadConfig({
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        REDIS_URL: 'redis://localhost:6379',
        [name]: value,
      });
    expect(parse).toThrow(new RegExp(`^Invalid configuration: ${name} `));
    if (value === 'private-invalid-value') expect(parse).not.toThrow(value);
  });
});
