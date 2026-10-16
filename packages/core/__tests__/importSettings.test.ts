import { randomBytes } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_WORKSPACE_ID,
  LEGACY_SETTINGS_CONTEXT,
  LEGACY_SETTINGS_PROVENANCE,
  SETTINGS_ROW_ID,
} from '../src/constants.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  instanceSettings,
  workspaceSettings,
  workspaces,
} from '../src/db/schema.ts';
import { retiredEnvKeys } from '../src/config/retiredEnvKeys.ts';
import { settingsValuesSchema } from '../src/schemas.ts';
import { effectiveConfig } from '../src/settings/effectiveConfig.ts';
import { importSettings } from '../src/settings/importSettings.ts';
import { operatorConfig } from '../src/settings/operatorConfig.ts';
import { readSettings } from '../src/settings/readSettings.ts';
import { sealSettings } from '../src/settings/sealSettings.ts';
import { writeSettings } from '../src/settings/writeSettings.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import type { Config, Db, EffectiveConfig, EnvSource } from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const WS = DEFAULT_WORKSPACE_ID;
const OTHER = '00000000-0000-4000-8000-0000000000bb';
const NOW = new Date('2026-10-16T09:00:00Z');
const allow = { authorize: () => Promise.resolve(true) };
const cleanups: (() => Promise<void>)[] = [];

async function freshDb(): Promise<{ db: Db; env: EnvSource }> {
  const database = await createTestDatabase();
  await runMigrations(database.url);
  const db = createDb(database.url);
  cleanups.push(async () => {
    await db.$client.end();
    await database.drop();
  });
  return {
    db,
    env: {
      DATABASE_URL: database.url,
      REDIS_URL: process.env.REDIS_URL,
      ENCRYPTION_KEY: KEY,
    },
  };
}

function okConfig(effective: EffectiveConfig): Config {
  if (effective.status !== 'ok') throw new Error(effective.status);
  return effective.config;
}

async function marker(db: Db) {
  const [row] = await db
    .select({ envImportedAt: instanceSettings.envImportedAt })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ROW_ID));
  return row?.envImportedAt ?? null;
}

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

describe('before the settings import', () => {
  it('reports import-required and refuses settings writes without writing', async () => {
    const { db, env } = await freshDb();
    expect(await effectiveConfig(db, env, WS)).toEqual({
      status: 'import-required',
    });
    expect((await operatorConfig(db, env)).status).toBe('import-required');
    expect(
      await writeSettings(
        db,
        env,
        WS,
        { set: { GITHUB_TOKEN: 'invented' }, clear: [], revision: 0 },
        NOW,
        allow,
      ),
    ).toBe('import-required');
    expect(await db.select().from(workspaceSettings)).toEqual([]);
  });
});

describe('importSettings', () => {
  it('initializes a fresh install with defaults', async () => {
    const { db, env } = await freshDb();
    await initializeSettings(db, env);
    expect(await marker(db)).not.toBeNull();
    const config = okConfig(await effectiveConfig(db, env, WS));
    expect(config.X_MONTHLY_CAP_USD).toBe(10);
    expect(config.LLM_MONTHLY_BUDGET_USD).toBe(5);
  });

  it('imports present env keys once, keeps zero, skips retired keys and omits a blank that means unset', async () => {
    const { db, env } = await freshDb();
    const productEnv = {
      ...env,
      GITHUB_TOKEN: 'invented-token',
      BRIEF_TIME: '06:45',
      SMTP_SECURE: 'false',
      BRIEF_MIN_RELEVANCE: '0',
      X_PRICE_PER_POST_READ: '0',
      LLM_MODEL: '',
    };
    const done = await importSettings(db, productEnv, {
      dryRun: false,
      now: NOW,
      limits: {},
    });
    expect(done).toMatchObject({ status: 'done' });
    expect(await readSettings(db, KEY, WS)).toEqual({
      status: 'ok',
      secrets: { GITHUB_TOKEN: 'invented-token' },
      options: {
        BRIEF_TIME: '06:45',
        BRIEF_MIN_RELEVANCE: '0',
      },
      revision: 1,
    });
    const config = okConfig(await effectiveConfig(db, productEnv, WS));
    expect(config.BRIEF_MIN_RELEVANCE).toBe(0);
    expect(config.X_PRICE_PER_POST_READ).toBe(0);
    const [before] = await db.select().from(instanceSettings);
    expect(
      await importSettings(
        db,
        { ...productEnv, BRIEF_TIME: '11:00' },
        { dryRun: false, now: new Date('2026-10-17T09:00:00Z'), limits: {} },
      ),
    ).toEqual({ status: 'already' });
    expect(await db.select().from(instanceSettings)).toEqual([before]);
    expect(
      okConfig(await effectiveConfig(db, { ...env, BRIEF_TIME: '11:00' }, WS))
        .BRIEF_TIME,
    ).toBe('06:45');
  });

  it('keeps a blank cap as the $0 it always meant, never the $10 default', async () => {
    const { db, env } = await freshDb();
    await importSettings(
      db,
      { ...env, X_MONTHLY_CAP_USD: '', GITHUB_TOKEN: '' },
      { dryRun: false, now: NOW, limits: {} },
    );
    expect(await readSettings(db, KEY, WS)).toEqual({
      status: 'ok',
      secrets: {},
      options: { X_MONTHLY_CAP_USD: '' },
      revision: 1,
    });
    expect(okConfig(await effectiveConfig(db, env, WS)).X_MONTHLY_CAP_USD).toBe(
      0,
    );
  });

  it('refuses a blank its field rejects, by key name, writing nothing', async () => {
    const { db, env } = await freshDb();
    expect(
      await importSettings(
        db,
        { ...env, SMTP_PORT: '' },
        { dryRun: false, now: NOW, limits: {} },
      ),
    ).toMatchObject({
      status: 'refused',
      reason: 'invalid',
      keys: ['SMTP_PORT'],
    });
    expect(await marker(db)).toBeNull();
    expect(await db.select().from(workspaceSettings)).toEqual([]);
  });

  it('writes nothing on a dry run', async () => {
    const { db, env } = await freshDb();
    expect(
      await importSettings(
        db,
        { ...env, GITHUB_TOKEN: 'invented-token' },
        { dryRun: true, now: NOW, limits: {} },
      ),
    ).toEqual({
      status: 'planned',
      plan: {
        operator: [],
        limits: [],
        workspaces: [{ id: WS, secrets: ['GITHUB_TOKEN'], options: [] }],
      },
    });
    expect(await marker(db)).toBeNull();
    expect(await db.select().from(workspaceSettings)).toEqual([]);
  });

  it.each([
    [
      'a cap above the operator maximum',
      { X_MONTHLY_CAP_USD: '500' },
      'limits',
      ['X_MONTHLY_CAP_USD'],
    ],
    [
      'a Jev model outside the allowed list',
      { JEV_MODEL: 'jev-0.1.0' },
      'invalid',
      ['JEV_MODEL'],
    ],
    [
      'an invalid operator value',
      { OUTPUT_REQUEST_TIMEOUT_MS: 'soon' },
      'invalid',
      ['OUTPUT_REQUEST_TIMEOUT_MS'],
    ],
  ])(
    'refuses %s by key name and leaves the marker unset',
    async (label, extra, reason, keys) => {
      const { db, env } = await freshDb();
      const outcome = await importSettings(
        db,
        { ...env, ...extra },
        { dryRun: false, now: NOW, limits: {} },
      );
      expect(outcome, label).toMatchObject({ status: 'refused', reason, keys });
      expect(await marker(db)).toBeNull();
      expect(await db.select().from(workspaceSettings)).toEqual([]);
    },
  );

  it('refuses sealed data it cannot open without a key', async () => {
    const { db, env } = await freshDb();
    await db.insert(workspaceSettings).values({
      workspaceId: WS,
      value: sealSettings({ GITHUB_TOKEN: 'invented' }, KEY, WS),
      revision: 2,
      updatedAt: NOW,
    });
    expect(
      await importSettings(
        db,
        { ...env, ENCRYPTION_KEY: undefined },
        { dryRun: false, now: NOW, limits: {} },
      ),
    ).toEqual({
      status: 'refused',
      reason: 'no-key',
      workspaceId: WS,
      keys: [],
    });
    expect(await marker(db)).toBeNull();
  });

  it('keeps stored values over env and splits an older mixed row', async () => {
    const { db, env } = await freshDb();
    await db.insert(workspaceSettings).values({
      workspaceId: WS,
      value: sealSettings(
        { GITHUB_TOKEN: 'stored-token', BRIEF_TIME: '08:15' },
        KEY,
        WS,
      ),
      revision: 4,
      updatedAt: NOW,
    });
    await importSettings(
      db,
      { ...env, GITHUB_TOKEN: 'env-token', BRIEF_TIME: '05:00' },
      { dryRun: false, now: NOW, limits: {} },
    );
    expect(await readSettings(db, KEY, WS)).toEqual({
      status: 'ok',
      secrets: { GITHUB_TOKEN: 'stored-token' },
      options: { BRIEF_TIME: '08:15' },
      revision: 5,
    });
  });

  it('imports a legacy instance row without a separate re-bind', async () => {
    const { db, env } = await freshDb();
    await db.insert(workspaceSettings).values({
      workspaceId: WS,
      value: encryptBound(
        JSON.stringify({ GITHUB_TOKEN: 'legacy-token', BRIEF_TIME: '09:30' }),
        KEY,
        LEGACY_SETTINGS_CONTEXT,
      ),
      revision: 3,
      updatedAt: NOW,
      legacyContext: LEGACY_SETTINGS_PROVENANCE,
    });
    expect(
      await importSettings(db, env, { dryRun: false, now: NOW, limits: {} }),
    ).toMatchObject({ status: 'done' });
    expect(await readSettings(db, KEY, WS)).toEqual({
      status: 'ok',
      secrets: { GITHUB_TOKEN: 'legacy-token' },
      options: { BRIEF_TIME: '09:30' },
      revision: 4,
    });
  });

  it('refuses a damaged stored value by key name', async () => {
    const { db, env } = await freshDb();
    await db.insert(workspaceSettings).values({
      workspaceId: WS,
      value: sealSettings({ OLLAMA_BASE_URL: 'file:///etc/passwd' }, KEY, WS),
      revision: 1,
      updatedAt: NOW,
    });
    expect(
      await importSettings(db, env, { dryRun: false, now: NOW, limits: {} }),
    ).toMatchObject({
      status: 'refused',
      reason: 'invalid',
      workspaceId: WS,
      keys: ['OLLAMA_BASE_URL'],
    });
    expect(await marker(db)).toBeNull();
  });
});

describe('after the settings import', () => {
  it('resolves two workspaces independently and pauses only the broken one', async () => {
    const { db, env } = await freshDb();
    await db.insert(workspaces).values({ id: OTHER, name: 'Other' });
    await initializeSettings(db, env);
    await writeSettings(
      db,
      env,
      WS,
      { set: { BRIEF_TIME: '07:00' }, clear: [], revision: 1 },
      NOW,
      allow,
    );
    await writeSettings(
      db,
      env,
      OTHER,
      { set: { BRIEF_TIME: '18:00' }, clear: [], revision: 1 },
      NOW,
      allow,
    );
    expect(okConfig(await effectiveConfig(db, env, WS)).BRIEF_TIME).toBe(
      '07:00',
    );
    expect(okConfig(await effectiveConfig(db, env, OTHER)).BRIEF_TIME).toBe(
      '18:00',
    );
    await db
      .update(workspaceSettings)
      .set({ options: { OLLAMA_BASE_URL: 'file:///etc/passwd' } })
      .where(eq(workspaceSettings.workspaceId, OTHER));
    expect((await effectiveConfig(db, env, OTHER)).status).toBe('invalid');
    expect(okConfig(await effectiveConfig(db, env, WS)).BRIEF_TIME).toBe(
      '07:00',
    );
  });

  it('fails closed when operator settings are damaged', async () => {
    const { db, env } = await freshDb();
    await initializeSettings(db, env);
    await db
      .update(instanceSettings)
      .set({ value: '{"values":{"OUTPUT_REQUEST_TIMEOUT_MS":"soon"}}' });
    expect(await effectiveConfig(db, env, WS)).toEqual({
      status: 'operator-invalid',
    });
    expect((await operatorConfig(db, env)).status).toBe('operator-invalid');
    expect(
      await writeSettings(
        db,
        env,
        WS,
        { set: { BRIEF_TIME: '07:00' }, clear: [], revision: 1 },
        NOW,
        allow,
      ),
    ).toBe('unreadable');
  });

  it('refuses a cap above the operator maximum without saving it', async () => {
    const { db, env } = await freshDb();
    await initializeSettings(db, env);
    const [before] = await db.select().from(workspaceSettings);
    expect(
      await writeSettings(
        db,
        env,
        WS,
        { set: { X_MONTHLY_CAP_USD: '500' }, clear: [], revision: 1 },
        NOW,
        allow,
      ),
    ).toBe('limit');
    expect(await db.select().from(workspaceSettings)).toEqual([before]);
  });

  it('keeps one section when another section saves', async () => {
    const { db, env } = await freshDb();
    await initializeSettings(db, env);
    await writeSettings(
      db,
      env,
      WS,
      {
        set: { BRIEF_TIME: '07:00', GITHUB_TOKEN: 'invented' },
        clear: [],
        revision: 1,
      },
      NOW,
      allow,
    );
    await writeSettings(
      db,
      env,
      WS,
      { set: { LLM_PROVIDER: 'anthropic' }, clear: [], revision: 2 },
      NOW,
      allow,
    );
    expect(await readSettings(db, KEY, WS)).toEqual({
      status: 'ok',
      secrets: { GITHUB_TOKEN: 'invented' },
      options: { BRIEF_TIME: '07:00', LLM_PROVIDER: 'anthropic' },
      revision: 3,
    });
  });

  it('judges a Jev model per workspace, so removing one only breaks the workspace using it', async () => {
    const { db, env } = await freshDb();
    await db.insert(workspaces).values({ id: OTHER, name: 'Other' });
    await initializeSettings(db, env);
    await db.update(instanceSettings).set({
      value: JSON.stringify({
        values: {},
        limits: { JEV_MODELS: ['jev-2.0.0'] },
      }),
    });
    await db
      .update(workspaceSettings)
      .set({ options: { JEV_MODEL: 'jev-2.0.0' } })
      .where(eq(workspaceSettings.workspaceId, WS));
    expect((await operatorConfig(db, env)).status).toBe('ok');
    expect(okConfig(await effectiveConfig(db, env, WS)).JEV_MODEL).toBe(
      'jev-2.0.0',
    );
    expect(await effectiveConfig(db, env, OTHER)).toMatchObject({
      status: 'invalid',
      problems: ['JEV_MODEL'],
    });
  });
});

describe('importSettings with stored operator data', () => {
  const unmarked = {
    values: { OUTPUT_REQUEST_TIMEOUT_MS: '7000' },
    limits: { BRIEF_MAX_MENTIONS_LIMIT: 300 },
  };

  async function withUnmarkedRow() {
    const fresh = await freshDb();
    await fresh.db.insert(instanceSettings).values({
      id: SETTINGS_ROW_ID,
      value: JSON.stringify(unmarked),
      secrets: 'sealed-system-smtp',
      revision: 2,
      updatedAt: NOW,
    });
    await fresh.db.insert(workspaceSettings).values({
      workspaceId: WS,
      value: sealSettings({}, KEY, WS),
      options: { X_MONTHLY_CAP_USD: '150' },
      revision: 1,
      updatedAt: NOW,
    });
    return fresh;
  }

  it('keeps stored operator values, limits and secrets over env, and needs an explicit limit for an old cap', async () => {
    const { db, env } = await withUnmarkedRow();
    const productEnv = {
      ...env,
      OUTPUT_REQUEST_TIMEOUT_MS: '9000',
      X_REQUEST_TIMEOUT_MS: '8000',
    };
    const [before] = await db.select().from(instanceSettings);
    expect(
      await importSettings(db, productEnv, {
        dryRun: false,
        now: NOW,
        limits: {},
      }),
    ).toEqual({
      status: 'refused',
      reason: 'limits',
      workspaceId: WS,
      keys: ['X_MONTHLY_CAP_USD'],
    });
    expect(await db.select().from(instanceSettings)).toEqual([before]);
    const choice = { X_MONTHLY_CAP_MAX_USD: 200 };
    const planned = await importSettings(db, productEnv, {
      dryRun: true,
      now: NOW,
      limits: choice,
    });
    const done = await importSettings(db, productEnv, {
      dryRun: false,
      now: NOW,
      limits: choice,
    });
    expect(planned.status).toBe('planned');
    expect(done.status).toBe('done');
    expect('plan' in done && done.plan).toEqual(
      'plan' in planned && planned.plan,
    );
    const [row] = await db.select().from(instanceSettings);
    expect(row?.secrets).toBe('sealed-system-smtp');
    expect(JSON.parse(row?.value ?? '')).toEqual({
      values: {
        OUTPUT_REQUEST_TIMEOUT_MS: '7000',
        X_REQUEST_TIMEOUT_MS: '8000',
      },
      limits: { BRIEF_MAX_MENTIONS_LIMIT: 300, X_MONTHLY_CAP_MAX_USD: 200 },
    });
    expect(okConfig(await effectiveConfig(db, env, WS)).X_MONTHLY_CAP_USD).toBe(
      150,
    );
  });
});

describe('retired settings', () => {
  async function legacyRow(options: Record<string, string>) {
    const { db, env } = await freshDb();
    await importSettings(
      db,
      { ...env, BRIEF_TIME: '06:45' },
      { dryRun: false, now: NOW, limits: {} },
    );
    await db
      .update(workspaceSettings)
      .set({ options: { BRIEF_TIME: '06:45', ...options } })
      .where(eq(workspaceSettings.workspaceId, WS));
    const stored = async () => {
      const [row] = await db
        .select({
          options: workspaceSettings.options,
          revision: workspaceSettings.revision,
        })
        .from(workspaceSettings)
        .where(eq(workspaceSettings.workspaceId, WS));
      return row;
    };
    return { db, env, stored };
  }

  it('reads a stored SMTP_SECURE without touching the row and drops it on the next save', async () => {
    const { db, env, stored } = await legacyRow({ SMTP_SECURE: 'true' });
    const before = await stored();
    expect(await readSettings(db, KEY, WS)).toMatchObject({
      status: 'ok',
      options: { BRIEF_TIME: '06:45' },
    });
    expect(okConfig(await effectiveConfig(db, env, WS)).BRIEF_TIME).toBe(
      '06:45',
    );
    expect(await stored()).toEqual(before);
    expect(
      await writeSettings(
        db,
        env,
        WS,
        { set: { BRIEF_TIME: '07:00' }, clear: [], revision: 0 },
        NOW,
        allow,
      ),
    ).toBe('conflict');
    expect(await stored()).toEqual(before);
    expect(
      await writeSettings(
        db,
        env,
        WS,
        { set: { BRIEF_TIME: '07:00' }, clear: [], revision: 1 },
        NOW,
        allow,
      ),
    ).toBe('ok');
    expect((await stored())?.options).toEqual({ BRIEF_TIME: '07:00' });
  });

  it('still refuses any other unknown stored key, unchanged', async () => {
    const { db, stored } = await legacyRow({ RETIRED_LOOKALIKE: 'true' });
    const before = await stored();
    expect((await readSettings(db, KEY, WS)).status).toBe('unreadable');
    expect(await stored()).toEqual(before);
  });

  it('drops SMTP_SECURE from sealed and legacy values but rejects other unknown keys', () => {
    expect(
      settingsValuesSchema.parse({ SMTP_SECURE: 'false', GITHUB_TOKEN: 't' }),
    ).toEqual({ GITHUB_TOKEN: 't' });
    expect(
      settingsValuesSchema.safeParse({ RETIRED_LOOKALIKE: 'false' }).success,
    ).toBe(false);
  });

  it('names a retired env key without its value', () => {
    expect(retiredEnvKeys({ SMTP_SECURE: 'true', SMTP_PORT: '465' })).toEqual([
      'SMTP_SECURE',
    ]);
  });
});
