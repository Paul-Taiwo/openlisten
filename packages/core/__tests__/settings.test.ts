import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SETTINGS_SECRET_CONTEXT } from '../src/constants.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { encryptSecret } from '../src/crypto/encryptSecret.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { settings } from '../src/db/schema.ts';
import { classifySettings } from '../src/settings/classifySettings.ts';
import { effectiveConfig } from '../src/settings/effectiveConfig.ts';
import { readSettings } from '../src/settings/readSettings.ts';
import { resetSettings } from '../src/settings/resetSettings.ts';
import { sealSettings } from '../src/settings/sealSettings.ts';
import { settingsRevision } from '../src/settings/settingsRevision.ts';
import { upgradeSettings } from '../src/settings/upgradeSettings.ts';
import { writeSettings } from '../src/settings/writeSettings.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type { Db, TestDatabase } from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const NOW = new Date('2026-10-14T12:00:00Z');
const allow = { authorize: () => Promise.resolve(true) };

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
        allow,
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
      allow,
    );
    expect(
      await writeSettings(
        db,
        env,
        { set: { GITHUB_TOKEN: 'gh2' }, clear: [], revision: 0 },
        NOW,
        allow,
      ),
    ).toBe('conflict');
    expect(
      await writeSettings(
        db,
        env,
        { set: {}, clear: ['BLUESKY_HANDLE'], revision: 1 },
        NOW,
        allow,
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
        allow,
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
        allow,
      ),
    ).toBe('no-key');
  });

  it('fails closed when stored settings cannot be read', async () => {
    await writeSettings(
      db,
      env,
      { set: { X_BEARER_TOKEN: 'secret-token' }, clear: [], revision: 0 },
      NOW,
      allow,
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
        allow,
      ),
    ).toBe('unreadable');
    expect(
      (await effectiveConfig(db, { ...env, ENCRYPTION_KEY: undefined })).status,
    ).toBe('unreadable');
  });

  it('treats a stored infrastructure key as unreadable instead of applying it', async () => {
    await db.insert(settings).values({
      id: 'instance',
      value: encryptBound(
        JSON.stringify({ DATABASE_URL: 'postgres://attacker/db' }),
        KEY,
        SETTINGS_SECRET_CONTEXT,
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
      value: sealSettings({ OLLAMA_BASE_URL: 'file:///etc/passwd' }, KEY),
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
          allow,
        ),
      ),
    );
    expect([...outcomes].sort()).toEqual(['conflict', 'ok']);
    expect(await settingsRevision(db)).toBe(1);
  });

  it('lets a valid stored value replace an invalid env value, and never saves an invalid result', async () => {
    const brokenEnv = { ...env, LLM_PROVIDER: 'not-a-provider' };
    expect(
      await writeSettings(
        db,
        brokenEnv,
        { set: { LLM_PROVIDER: 'anthropic' }, clear: [], revision: 0 },
        NOW,
        allow,
      ),
    ).toBe('ok');
    const fixed = await effectiveConfig(db, brokenEnv);
    expect(fixed.status).toBe('ok');
    expect(fixed.config.LLM_PROVIDER).toBe('anthropic');
    expect(
      await writeSettings(
        db,
        brokenEnv,
        { set: {}, clear: ['LLM_PROVIDER'], revision: 1 },
        NOW,
        allow,
      ),
    ).toBe('invalid');
    expect((await effectiveConfig(db, brokenEnv)).config.LLM_PROVIDER).toBe(
      'anthropic',
    );
    await db.delete(settings);
    expect(await classifySettings(db, brokenEnv)).toMatchObject({
      status: 'env-invalid',
      problems: ['LLM_PROVIDER'],
    });
  });

  it('tells damaged saved settings apart from a missing or changed key', async () => {
    expect((await classifySettings(db, env)).status).toBe('ok');
    expect(
      (await classifySettings(db, { ...env, ENCRYPTION_KEY: undefined }))
        .status,
    ).toBe('no-key');
    await db.insert(settings).values({
      id: 'instance',
      value: sealSettings({ OLLAMA_BASE_URL: 'file:///etc/passwd' }, KEY),
      revision: 3,
      updatedAt: NOW,
    });
    expect(await classifySettings(db, env)).toMatchObject({
      status: 'damaged',
      revision: 3,
      problems: ['OLLAMA_BASE_URL'],
    });
    expect(
      (await classifySettings(db, { ...env, ENCRYPTION_KEY: undefined }))
        .status,
    ).toBe('locked');
  });

  it('runs the apply step inside the save and writes nothing when it refuses', async () => {
    const seen: string[] = [];
    expect(
      await writeSettings(
        db,
        env,
        { set: { GITHUB_TOKEN: 'gh' }, clear: [], revision: 0 },
        NOW,
        {
          authorize: () => Promise.resolve(true),
          apply: (transaction, config) => {
            seen.push(typeof transaction);
            seen.push(String(config.GITHUB_TOKEN));
            return Promise.resolve(false);
          },
        },
      ),
    ).toBe('failed');
    expect(seen).toEqual(['object', 'gh']);
    expect(await settingsRevision(db)).toBe(0);
  });

  it('replaces settings that can no longer be read, keeping the revision moving', async () => {
    await writeSettings(
      db,
      env,
      { set: { X_BEARER_TOKEN: 'secret-token' }, clear: [], revision: 0 },
      NOW,
      allow,
    );
    const rotated = {
      ...env,
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    };
    expect((await effectiveConfig(db, rotated)).status).toBe('unreadable');
    expect(await resetSettings(db, rotated, NOW, 0)).toBe('conflict');
    expect(await resetSettings(db, rotated, NOW, 1)).toBe('ok');
    expect(await effectiveConfig(db, rotated)).toMatchObject({
      status: 'ok',
      revision: 2,
    });
  });

  it('asks for authorization for any submitted key, so a guess cannot be checked, and writes nothing when refused', async () => {
    await writeSettings(
      db,
      env,
      { set: { GITHUB_TOKEN: 'gh' }, clear: [], revision: 0 },
      NOW,
      allow,
    );
    let asked = 0;
    const refuse = () => {
      asked += 1;
      return Promise.resolve(false);
    };
    expect(
      await writeSettings(db, env, { set: {}, clear: [], revision: 1 }, NOW, {
        authorize: refuse,
      }),
    ).toBe('ok');
    expect(asked).toBe(0);
    expect(
      await writeSettings(
        db,
        env,
        { set: { GITHUB_TOKEN: 'gh' }, clear: [], revision: 1 },
        NOW,
        { authorize: refuse },
      ),
    ).toBe('password');
    expect(asked).toBe(1);
    expect(
      await writeSettings(
        db,
        env,
        { set: { LLM_PRICE_INPUT_PER_MTOK: '0' }, clear: [], revision: 1 },
        NOW,
        { authorize: refuse },
      ),
    ).toBe('password');
    expect(asked).toBe(2);
    expect(
      await writeSettings(
        db,
        env,
        { set: { GITHUB_TOKEN: 'gh' }, clear: [], revision: 1 },
        NOW,
        allow,
      ),
    ).toBe('ok');
    expect(await settingsRevision(db)).toBe(1);
    expect(await readSettings(db, KEY)).toMatchObject({
      values: { GITHUB_TOKEN: 'gh' },
      revision: 1,
    });
  });

  it('uses env alone when nothing is stored', async () => {
    expect(await effectiveConfig(db, env)).toMatchObject({
      status: 'ok',
      revision: 0,
    });
  });
});

describe('settings envelope', () => {
  const LEGACY_AT = new Date('2026-09-01T08:00:00Z');

  async function storeLegacy(plaintext: string, key = KEY) {
    await db.insert(settings).values({
      id: 'instance',
      value: encryptSecret(plaintext, key),
      revision: 5,
      updatedAt: LEGACY_AT,
    });
    const [row] = await db.select().from(settings);
    return row?.value;
  }

  async function storedRow() {
    const [row] = await db.select().from(settings);
    return row;
  }

  it('writes v2 on a normal save and on a reset', async () => {
    await writeSettings(
      db,
      env,
      { set: { GITHUB_TOKEN: 'gh' }, clear: [], revision: 0 },
      NOW,
      allow,
    );
    expect((await storedRow())?.value.startsWith('v2.')).toBe(true);
    expect(await resetSettings(db, env, NOW, 1)).toBe('ok');
    expect((await storedRow())?.value.startsWith('v2.')).toBe(true);
  });

  it('reads a legacy v1 row as unreadable until it is upgraded', async () => {
    await storeLegacy(JSON.stringify({ GITHUB_TOKEN: 'gh' }));
    expect(await readSettings(db, KEY)).toEqual({
      status: 'unreadable',
      revision: 5,
    });
  });

  it('re-seals a valid legacy row once, keeping its values, revision and time', async () => {
    await storeLegacy(
      JSON.stringify({ GITHUB_TOKEN: 'gh', BLUESKY_HANDLE: 'me.bsky.social' }),
    );
    const outcomes = await Promise.all([
      upgradeSettings(db, env),
      upgradeSettings(db, env),
    ]);
    expect(outcomes.sort()).toEqual(['current', 'upgraded']);
    const row = await storedRow();
    expect(row?.value.startsWith('v2.')).toBe(true);
    expect(row?.revision).toBe(5);
    expect(row?.updatedAt).toEqual(LEGACY_AT);
    expect(await readSettings(db, KEY)).toEqual({
      status: 'ok',
      values: { GITHUB_TOKEN: 'gh', BLUESKY_HANDLE: 'me.bsky.social' },
      revision: 5,
    });
    expect(await upgradeSettings(db, env)).toBe('current');
    expect((await storedRow())?.value).toBe(row?.value);
  });

  it('leaves a corrupt, invalid, foreign-key or keyless legacy row untouched', async () => {
    const cases: [string, string, NodeJS.ProcessEnv, string][] = [
      ['not json', KEY, env, 'unreadable'],
      [
        JSON.stringify({ DATABASE_URL: 'postgres://x/db' }),
        KEY,
        env,
        'unreadable',
      ],
      [
        JSON.stringify({ GITHUB_TOKEN: 'gh' }),
        randomBytes(32).toString('base64'),
        env,
        'unreadable',
      ],
      [
        JSON.stringify({ GITHUB_TOKEN: 'gh' }),
        KEY,
        { ...env, ENCRYPTION_KEY: undefined },
        'no-key',
      ],
    ];
    for (const [plaintext, sealKey, upgradeEnv, outcome] of cases) {
      await db.delete(settings);
      const before = await storeLegacy(plaintext, sealKey);
      expect(await upgradeSettings(db, upgradeEnv)).toBe(outcome);
      expect(await storedRow()).toMatchObject({
        value: before,
        revision: 5,
        updatedAt: LEGACY_AT,
      });
    }
  });

  it('leaves an unknown envelope untouched and reports it unreadable', async () => {
    for (const value of ['v3.a.b.c', 'garbage']) {
      await db.delete(settings);
      await db
        .insert(settings)
        .values({ id: 'instance', value, revision: 5, updatedAt: LEGACY_AT });
      expect(await upgradeSettings(db, env)).toBe('unreadable');
      expect((await storedRow())?.value).toBe(value);
    }
  });

  it('has nothing to do when no settings are stored', async () => {
    expect(await upgradeSettings(db, env)).toBe('none');
  });
});
