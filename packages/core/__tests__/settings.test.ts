import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { encryptSecret } from '../src/crypto/encryptSecret.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { settings } from '../src/db/schema.ts';
import { effectiveConfig } from '../src/settings/effectiveConfig.ts';
import { readSettings } from '../src/settings/readSettings.ts';
import { settingsRevision } from '../src/settings/settingsRevision.ts';
import { writeSettings } from '../src/settings/writeSettings.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type { Db, TestDatabase } from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const NOW = new Date('2026-10-14T12:00:00Z');

let testDb: TestDatabase;
let db: Db;
let env: NodeJS.ProcessEnv;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  env = { ...process.env, DATABASE_URL: testDb.url, ENCRYPTION_KEY: KEY };
});

beforeEach(async () => {
  await db.delete(settings);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('settings', () => {
  it('stores values encrypted and lays them over env', async () => {
    expect(
      await writeSettings(
        db,
        env,
        { set: { X_BEARER_TOKEN: 'secret-token' }, clear: [], revision: 0 },
        NOW,
      ),
    ).toBe('ok');
    const [row] = await db.select().from(settings);
    expect(row?.value).not.toContain('secret-token');
    expect(row?.revision).toBe(1);
    expect(await readSettings(db, KEY)).toEqual({
      status: 'ok',
      values: { X_BEARER_TOKEN: 'secret-token' },
      revision: 1,
    });
    const effective = await effectiveConfig(db, env);
    expect(effective.status).toBe('ok');
    expect(effective.config.X_BEARER_TOKEN).toBe('secret-token');
  });

  it('keeps untouched values, clears only on request, and refuses a stale revision', async () => {
    await writeSettings(
      db,
      env,
      {
        set: { GITHUB_TOKEN: 'gh', BLUESKY_HANDLE: 'me.bsky.social' },
        clear: [],
        revision: 0,
      },
      NOW,
    );
    expect(
      await writeSettings(
        db,
        env,
        { set: { GITHUB_TOKEN: 'gh2' }, clear: [], revision: 0 },
        NOW,
      ),
    ).toBe('conflict');
    expect(
      await writeSettings(
        db,
        env,
        { set: {}, clear: ['BLUESKY_HANDLE'], revision: 1 },
        NOW,
      ),
    ).toBe('ok');
    expect(await readSettings(db, KEY)).toMatchObject({
      values: { GITHUB_TOKEN: 'gh' },
      revision: 2,
    });
    expect(await settingsRevision(db)).toBe(2);
  });

  it('refuses a value the configuration would reject', async () => {
    expect(
      await writeSettings(
        db,
        env,
        { set: { LLM_PROVIDER: 'not-a-provider' }, clear: [], revision: 0 },
        NOW,
      ),
    ).toBe('invalid');
    expect(await settingsRevision(db)).toBe(0);
  });

  it('needs an encryption key to save', async () => {
    expect(
      await writeSettings(
        db,
        { ...env, ENCRYPTION_KEY: undefined },
        { set: { GITHUB_TOKEN: 'gh' }, clear: [], revision: 0 },
        NOW,
      ),
    ).toBe('no-key');
  });

  it('fails closed when stored settings cannot be read', async () => {
    await writeSettings(
      db,
      env,
      { set: { X_BEARER_TOKEN: 'secret-token' }, clear: [], revision: 0 },
      NOW,
    );
    const otherKey = {
      ...env,
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    };
    const effective = await effectiveConfig(db, otherKey);
    expect(effective.status).toBe('unreadable');
    expect(
      await writeSettings(
        db,
        otherKey,
        { set: { GITHUB_TOKEN: 'gh' }, clear: [], revision: 1 },
        NOW,
      ),
    ).toBe('unreadable');
    expect(
      (await effectiveConfig(db, { ...env, ENCRYPTION_KEY: undefined })).status,
    ).toBe('unreadable');
  });

  it('treats a stored infrastructure key as unreadable instead of applying it', async () => {
    await db.insert(settings).values({
      id: 'instance',
      value: encryptSecret(
        JSON.stringify({ DATABASE_URL: 'postgres://attacker/db' }),
        KEY,
      ),
      revision: 1,
      updatedAt: NOW,
    });
    const effective = await effectiveConfig(db, env);
    expect(effective.status).toBe('unreadable');
    expect(effective.config.DATABASE_URL).toBe(testDb.url);
  });

  it('names a stored value that fails validation, without its value', async () => {
    await db.insert(settings).values({
      id: 'instance',
      value: encryptSecret(
        JSON.stringify({ OLLAMA_BASE_URL: 'file:///etc/passwd' }),
        KEY,
      ),
      revision: 1,
      updatedAt: NOW,
    });
    expect(await effectiveConfig(db, env)).toMatchObject({
      status: 'unreadable',
      problems: ['OLLAMA_BASE_URL'],
    });
  });

  it('lets only one of two first saves win', async () => {
    const outcomes = await Promise.all(
      ['first', 'second'].map((token) =>
        writeSettings(
          db,
          env,
          { set: { GITHUB_TOKEN: token }, clear: [], revision: 0 },
          NOW,
        ),
      ),
    );
    expect([...outcomes].sort()).toEqual(['conflict', 'ok']);
    expect(await settingsRevision(db)).toBe(1);
  });

  it('lets a valid stored value replace an invalid env value, and fails closed on an invalid result', async () => {
    const brokenEnv = { ...env, LLM_PROVIDER: 'not-a-provider' };
    expect(
      await writeSettings(
        db,
        brokenEnv,
        { set: { LLM_PROVIDER: 'anthropic' }, clear: [], revision: 0 },
        NOW,
      ),
    ).toBe('ok');
    const fixed = await effectiveConfig(db, brokenEnv);
    expect(fixed.status).toBe('ok');
    expect(fixed.config.LLM_PROVIDER).toBe('anthropic');
    await writeSettings(
      db,
      brokenEnv,
      { set: {}, clear: ['LLM_PROVIDER'], revision: 1 },
      NOW,
    );
    expect(await effectiveConfig(db, brokenEnv)).toMatchObject({
      status: 'unreadable',
      problems: ['LLM_PROVIDER'],
    });
  });

  it('uses env alone when nothing is stored', async () => {
    expect(await effectiveConfig(db, env)).toMatchObject({
      status: 'ok',
      revision: 0,
    });
  });
});
