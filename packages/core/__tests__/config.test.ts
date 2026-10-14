import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config/loadConfig.ts';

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
    ).toMatchObject({
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      REDIS_URL: 'redis://localhost:6379',
      HN_HITS_PER_PAGE: 100,
      HN_REQUEST_TIMEOUT_MS: 10_000,
      HN_INITIAL_LOOKBACK_HOURS: 24,
      SEARCH_OVERLAP_MINUTES: 15,
      X_MAX_RESULTS: 100,
      REDDIT_PAGE_SIZE: 100,
      REDDIT_RETRY_ATTEMPTS: 2,
      X_INITIAL_LOOKBACK_HOURS: 24,
      X_QUERY_LANGUAGES: [],
      BUDGET_WARNING_PERCENT: 80,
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

  it('leaves GitHub and Bluesky disabled without credentials', () => {
    const config = loadConfig({
      DATABASE_URL: 'postgres://u:p@localhost/db',
      REDIS_URL: 'redis://localhost',
      GITHUB_TOKEN: '',
      BLUESKY_HANDLE: ' ',
      BLUESKY_APP_PASSWORD: '',
    });
    expect(config.GITHUB_TOKEN).toBeUndefined();
    expect(config.BLUESKY_HANDLE).toBeUndefined();
    expect(config.BLUESKY_APP_PASSWORD).toBeUndefined();
    expect(config.GITHUB_BACKOFF_MS).toBe(60_000);
    expect(config.BLUESKY_SERVICE_URL).toBe('https://bsky.social');
  });

  it('parses GitHub and Bluesky settings and credentials', () => {
    const config = loadConfig({
      DATABASE_URL: 'postgres://u:p@localhost/db',
      REDIS_URL: 'redis://localhost',
      GITHUB_TOKEN: 'fake-token',
      GITHUB_PAGE_SIZE: '25',
      GITHUB_RETRY_ATTEMPTS: '3',
      BLUESKY_HANDLE: 'example.test',
      BLUESKY_APP_PASSWORD: 'fake-password',
      BLUESKY_INITIAL_LOOKBACK_HOURS: '6',
    });
    expect(config.GITHUB_TOKEN).toBe('fake-token');
    expect(config.GITHUB_PAGE_SIZE).toBe(25);
    expect(config.GITHUB_RETRY_ATTEMPTS).toBe(3);
    expect(config.BLUESKY_HANDLE).toBe('example.test');
    expect(config.BLUESKY_APP_PASSWORD).toBe('fake-password');
    expect(config.BLUESKY_INITIAL_LOOKBACK_HOURS).toBe(6);
  });

  it.each([
    ['GITHUB_PAGE_SIZE', '101'],
    ['GITHUB_RETRY_ATTEMPTS', '-1'],
    ['GITHUB_BACKOFF_MS', '59999'],
    ['BLUESKY_PAGE_SIZE', '0'],
    ['BLUESKY_SERVICE_URL', 'http://example.test'],
    ['BLUESKY_SERVICE_URL', 'https://user:password@example.test'],
  ])('rejects invalid source setting %s', (name, value) => {
    expect(() =>
      loadConfig({
        DATABASE_URL: 'postgres://u:p@localhost/db',
        REDIS_URL: 'redis://localhost',
        [name]: value,
      }),
    ).toThrow(new RegExp(`^Invalid configuration: ${name} `));
  });

  it('parses X query languages as a list of codes', () => {
    expect(
      loadConfig({
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        REDIS_URL: 'redis://localhost:6379',
        X_QUERY_LANGUAGES: 'en, fr',
      }).X_QUERY_LANGUAGES,
    ).toEqual(['en', 'fr']);
    expect(() =>
      loadConfig({
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        REDIS_URL: 'redis://localhost:6379',
        X_QUERY_LANGUAGES: 'english',
      }),
    ).toThrow('X_QUERY_LANGUAGES');
  });

  it('parses REGION_PACKS as a list of pack codes', () => {
    expect(
      loadConfig({
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        REDIS_URL: 'redis://localhost:6379',
        REGION_PACKS: 'ng, ke',
      }).REGION_PACKS,
    ).toEqual(['ng', 'ke']);
  });

  it('parses brief recipients and rejects a bad brief time or zone', () => {
    const base = {
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      REDIS_URL: 'redis://localhost:6379',
    };
    expect(
      loadConfig({ ...base, BRIEF_TO: 'a@example.com, b@example.com' })
        .BRIEF_TO,
    ).toEqual(['a@example.com', 'b@example.com']);
    expect(() => loadConfig({ ...base, BRIEF_TIME: '25:00' })).toThrow(
      /BRIEF_TIME/,
    );
    expect(() => loadConfig({ ...base, BRIEF_TIMEZONE: 'Mars/Base' })).toThrow(
      /BRIEF_TIMEZONE/,
    );
    expect(
      loadConfig({ ...base, BRIEF_TIMEZONE: 'Africa/Lagos' }),
    ).toMatchObject({
      BRIEF_TIMEZONE: 'Africa/Lagos',
      BRIEF_TIME: '08:00',
      SMTP_SECURE: false,
    });
  });

  it('accepts every pack code a pack folder may use', () => {
    expect(
      loadConfig({
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        REDIS_URL: 'redis://localhost:6379',
        REGION_PACKS: 'ng-lagos,west-africa2',
      }).REGION_PACKS,
    ).toEqual(['ng-lagos', 'west-africa2']);
  });

  it('treats a blank LLM price as missing, not zero', () => {
    const config = loadConfig({
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      REDIS_URL: 'redis://localhost:6379',
      LLM_PRICE_INPUT_PER_MTOK: '',
      LLM_PRICE_OUTPUT_PER_MTOK: '10',
    });
    expect(config.LLM_PRICE_INPUT_PER_MTOK).toBeUndefined();
    expect(config.LLM_PRICE_OUTPUT_PER_MTOK).toBe(10);
  });

  it.each([
    ['REGION_PACKS', 'ng,Bad_Code'],
    ['X_QUERY_LANGUAGES', 'en,english'],
  ])('reports a bad %s entry as invalid, not missing', (name, value) => {
    expect(() =>
      loadConfig({
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        REDIS_URL: 'redis://localhost:6379',
        [name]: value,
      }),
    ).toThrow(new RegExp(`^Invalid configuration: ${name} entry 2 `));
  });

  it('does not print a bad list entry', () => {
    expect(() =>
      loadConfig({
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        REDIS_URL: 'redis://localhost:6379',
        REGION_PACKS: 'secret_like_value',
      }),
    ).not.toThrow(/secret_like_value/);
  });
});
