import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  loadConfig,
  runMigrations,
  workspaceFetch,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { checkBluesky } from '../src/checks/checkBluesky.ts';
import { checkGitHub } from '../src/checks/checkGitHub.ts';
import { checkReddit } from '../src/checks/checkReddit.ts';

const base = {
  DATABASE_URL: 'postgres://localhost/db',
  REDIS_URL: 'redis://localhost:6379',
};

function recorder(status: number) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetcher = ((input: string | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return Promise.resolve(new Response('{}', { status }));
  }) as typeof fetch;
  return { calls, fetcher };
}

let testDb: TestDatabase;
let db: Db;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('connection checks', () => {
  it('reports missing credentials without a request', async () => {
    const { calls, fetcher } = recorder(200);
    const config = loadConfig(base);
    expect(await checkGitHub(config, fetcher)).toBe('missing');
    expect(await checkBluesky(config, fetcher)).toBe('missing');
    expect(await checkReddit(config, fetcher)).toBe('missing');
    expect(calls).toEqual([]);
  });

  it('checks GitHub with the token against the free rate limit endpoint', async () => {
    const { calls, fetcher } = recorder(200);
    const config = loadConfig({ ...base, GITHUB_TOKEN: 'gh-token' });
    expect(await checkGitHub(config, fetcher)).toBe('ok');
    expect(calls[0]?.url).toBe('https://api.github.com/rate_limit');
    expect(new Headers(calls[0]?.init?.headers).get('Authorization')).toBe(
      'Bearer gh-token',
    );
    expect(await checkGitHub(config, recorder(401).fetcher)).toBe('failed');
  });

  it('signs in to Bluesky with the handle and app password', async () => {
    const { calls, fetcher } = recorder(200);
    const config = loadConfig({
      ...base,
      BLUESKY_HANDLE: 'me.bsky.social',
      BLUESKY_APP_PASSWORD: 'app-pass',
    });
    expect(await checkBluesky(config, fetcher)).toBe('ok');
    expect(calls[0]?.url).toContain('/xrpc/com.atproto.server.createSession');
    expect(calls[0]?.init?.body).toBe(
      JSON.stringify({ identifier: 'me.bsky.social', password: 'app-pass' }),
    );
    expect(await checkBluesky(config, recorder(401).fetcher)).toBe('failed');
  });

  it('asks Reddit for a password-grant token', async () => {
    const { calls, fetcher } = recorder(200);
    const config = loadConfig({
      ...base,
      REDDIT_CLIENT_ID: 'id',
      REDDIT_CLIENT_SECRET: 'secret',
      REDDIT_USERNAME: 'user',
      REDDIT_PASSWORD: 'pass',
      REDDIT_USER_AGENT: 'openlisten test by user',
    });
    expect(await checkReddit(config, fetcher)).toBe('ok');
    expect(calls[0]?.url).toBe('https://www.reddit.com/api/v1/access_token');
    expect(calls[0]?.init?.body).toContain('grant_type=password');
    expect(await checkReddit(config, recorder(401).fetcher)).toBe('failed');
  });

  it('reports a network error as a failed check', async () => {
    const failing = (() =>
      Promise.reject(new Error('offline'))) as typeof fetch;
    const config = loadConfig({ ...base, GITHUB_TOKEN: 'gh-token' });
    expect(await checkGitHub(config, failing)).toBe('failed');
  });

  it('reports a private service refused by the workspace policy', async () => {
    const config = loadConfig({
      ...base,
      BLUESKY_HANDLE: 'invented.example',
      BLUESKY_APP_PASSWORD: 'invented-password',
      BLUESKY_SERVICE_URL: 'https://localhost:8443',
    });
    expect(
      await checkBluesky(
        config,
        workspaceFetch(db, DEFAULT_WORKSPACE_ID, 'credentialed'),
      ),
    ).toBe('refused-address');
  });
});
