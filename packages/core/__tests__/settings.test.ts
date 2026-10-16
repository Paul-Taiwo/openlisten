import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { eq } from 'drizzle-orm';
import { z } from 'zod';

import {
  DEFAULT_WORKSPACE_ID,
  LEGACY_SETTINGS_CONTEXT,
  LEGACY_SETTINGS_PROVENANCE,
} from '../src/constants.ts';
import { decryptBound } from '../src/crypto/decryptBound.ts';
import { routeContext } from '../src/crypto/routeContext.ts';
import { workspaceSettingsContext } from '../src/crypto/workspaceSettingsContext.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { encryptSecret } from '../src/crypto/encryptSecret.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  projects,
  routes,
  sources,
  workspaceSettings,
  workspaces,
} from '../src/db/schema.ts';
import { classifySettings } from '../src/settings/classifySettings.ts';
import { effectiveConfig } from '../src/settings/effectiveConfig.ts';
import { readSettings } from '../src/settings/readSettings.ts';
import { resetSettings } from '../src/settings/resetSettings.ts';
import { sealSettings } from '../src/settings/sealSettings.ts';
import { settingsRevision } from '../src/settings/settingsRevision.ts';
import { rebindWorkspace } from '../src/settings/rebindWorkspace.ts';
import { workspaceState } from '../src/settings/workspaceState.ts';
import { writeSettings } from '../src/settings/writeSettings.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import type {
  Config,
  Db,
  EffectiveConfig,
  TestDatabase,
} from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const WS = DEFAULT_WORKSPACE_ID;
const validRoute = (value: unknown) =>
  z.object({ kind: z.string() }).safeParse(value).success;
const NOW = new Date('2026-10-14T12:00:00Z');
const allow = { authorize: () => Promise.resolve(true) };
const sealedNothing = () => sealSettings({}, KEY, WS);

function okConfig(effective: EffectiveConfig): Config {
  if (effective.status !== 'ok') throw new Error(effective.status);
  return effective.config;
}

let testDb: TestDatabase;
let db: Db;
let env: NodeJS.ProcessEnv;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  env = { ...testEnv(), DATABASE_URL: testDb.url, ENCRYPTION_KEY: KEY };
  await initializeSettings(db, env);
});

beforeEach(async () => {
  await db.delete(workspaceSettings);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('settings', () => {
  it('seals secrets, keeps options plain, and lays both over operator settings', async () => {
    expect(
      await writeSettings(
        db,
        env,
        WS,
        {
          set: { X_BEARER_TOKEN: 'secret-token', BRIEF_TIME: '07:30' },
          clear: [],
          revision: 0,
        },
        NOW,
        allow,
      ),
    ).toBe('ok');
    const [row] = await db.select().from(workspaceSettings);
    expect(row?.value).not.toContain('secret-token');
    expect(row?.options).toEqual({ BRIEF_TIME: '07:30' });
    expect(row?.revision).toBe(1);
    expect(await readSettings(db, KEY, WS)).toEqual({
      status: 'ok',
      secrets: { X_BEARER_TOKEN: 'secret-token' },
      options: { BRIEF_TIME: '07:30' },
      revision: 1,
    });
    const config = okConfig(await effectiveConfig(db, env, WS));
    expect(config.X_BEARER_TOKEN).toBe('secret-token');
    expect(config.BRIEF_TIME).toBe('07:30');
  });

  it('keeps untouched values, clears only on request, and refuses a stale revision', async () => {
    await writeSettings(
      db,
      env,
      WS,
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
        WS,
        { set: { GITHUB_TOKEN: 'gh2' }, clear: [], revision: 0 },
        NOW,
        allow,
      ),
    ).toBe('conflict');
    expect(
      await writeSettings(
        db,
        env,
        WS,
        { set: {}, clear: ['BLUESKY_HANDLE'], revision: 1 },
        NOW,
        allow,
      ),
    ).toBe('ok');
    expect(await readSettings(db, KEY, WS)).toEqual({
      status: 'ok',
      secrets: { GITHUB_TOKEN: 'gh' },
      options: {},
      revision: 2,
    });
    expect(await settingsRevision(db, WS)).toBe(2);
  });

  it('refuses a value the configuration would reject', async () => {
    expect(
      await writeSettings(
        db,
        env,
        WS,
        { set: { LLM_PROVIDER: 'not-a-provider' }, clear: [], revision: 0 },
        NOW,
        allow,
      ),
    ).toBe('invalid');
    expect(await settingsRevision(db, WS)).toBe(0);
  });

  it('needs an encryption key to save', async () => {
    expect(
      await writeSettings(
        db,
        { ...env, ENCRYPTION_KEY: undefined },
        WS,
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
      WS,
      { set: { X_BEARER_TOKEN: 'secret-token' }, clear: [], revision: 0 },
      NOW,
      allow,
    );
    const otherKey = {
      ...env,
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    };
    const effective = await effectiveConfig(db, otherKey, WS);
    expect(effective.status).toBe('unreadable');
    expect(
      await writeSettings(
        db,
        otherKey,
        WS,
        { set: { GITHUB_TOKEN: 'gh' }, clear: [], revision: 1 },
        NOW,
        allow,
      ),
    ).toBe('unreadable');
    expect(
      (await effectiveConfig(db, { ...env, ENCRYPTION_KEY: undefined }, WS))
        .status,
    ).toBe('unreadable');
  });

  it('treats a stored infrastructure key as unreadable instead of applying it', async () => {
    await db.insert(workspaceSettings).values({
      workspaceId: WS,
      value: encryptBound(
        JSON.stringify({ DATABASE_URL: 'postgres://attacker/db' }),
        KEY,
        workspaceSettingsContext(WS),
      ),
      revision: 1,
      updatedAt: NOW,
    });
    expect((await effectiveConfig(db, env, WS)).status).toBe('unreadable');
    await db.update(workspaceSettings).set({
      value: sealedNothing(),
      options: { DATABASE_URL: 'postgres://attacker/db' },
    });
    expect((await effectiveConfig(db, env, WS)).status).toBe('unreadable');
  });

  it('names a stored value that fails validation, without its value', async () => {
    await db.insert(workspaceSettings).values({
      workspaceId: WS,
      value: sealedNothing(),
      options: { OLLAMA_BASE_URL: 'file:///etc/passwd' },
      revision: 1,
      updatedAt: NOW,
    });
    expect(await effectiveConfig(db, env, WS)).toEqual({
      status: 'invalid',
      revision: 1,
      problems: ['OLLAMA_BASE_URL'],
    });
  });

  it('treats a secret stored as a plain option as unreadable', async () => {
    await db.insert(workspaceSettings).values({
      workspaceId: WS,
      value: sealedNothing(),
      options: { GITHUB_TOKEN: 'gh' },
      revision: 1,
      updatedAt: NOW,
    });
    expect((await effectiveConfig(db, env, WS)).status).toBe('unreadable');
  });

  it('lets only one of two first saves win', async () => {
    const outcomes = await Promise.all(
      ['first', 'second'].map((token) =>
        writeSettings(
          db,
          env,
          WS,
          { set: { GITHUB_TOKEN: token }, clear: [], revision: 0 },
          NOW,
          allow,
        ),
      ),
    );
    expect([...outcomes].sort()).toEqual(['conflict', 'ok']);
    expect(await settingsRevision(db, WS)).toBe(1);
  });

  it('ignores product keys in env once settings are imported', async () => {
    const productEnv = {
      ...env,
      LLM_PROVIDER: 'not-a-provider',
      BRIEF_TIME: '05:00',
      GITHUB_TOKEN: 'from-env',
    };
    const config = okConfig(await effectiveConfig(db, productEnv, WS));
    expect(config.LLM_PROVIDER).toBe(
      okConfig(await effectiveConfig(db, env, WS)).LLM_PROVIDER,
    );
    expect(config.BRIEF_TIME).not.toBe('05:00');
    expect(config.GITHUB_TOKEN).toBeUndefined();
    expect((await classifySettings(db, productEnv, WS)).status).toBe('ok');
    expect(
      await writeSettings(
        db,
        productEnv,
        WS,
        { set: { GITHUB_TOKEN: 'gh' }, clear: [], revision: 0 },
        NOW,
        allow,
      ),
    ).toBe('ok');
  });

  it('tells damaged saved settings apart from a missing or changed key', async () => {
    expect((await classifySettings(db, env, WS)).status).toBe('ok');
    expect(
      (await classifySettings(db, { ...env, ENCRYPTION_KEY: undefined }, WS))
        .status,
    ).toBe('no-key');
    await db.insert(workspaceSettings).values({
      workspaceId: WS,
      value: sealedNothing(),
      options: { OLLAMA_BASE_URL: 'file:///etc/passwd' },
      revision: 3,
      updatedAt: NOW,
    });
    expect(await classifySettings(db, env, WS)).toMatchObject({
      status: 'damaged',
      revision: 3,
      problems: ['OLLAMA_BASE_URL'],
    });
    expect(
      (await classifySettings(db, { ...env, ENCRYPTION_KEY: undefined }, WS))
        .status,
    ).toBe('locked');
  });

  it('runs the apply step inside the save and writes nothing when it refuses', async () => {
    const seen: string[] = [];
    expect(
      await writeSettings(
        db,
        env,
        WS,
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
    expect(await settingsRevision(db, WS)).toBe(0);
  });

  it('replaces settings that can no longer be read, keeping the revision moving', async () => {
    await writeSettings(
      db,
      env,
      WS,
      { set: { X_BEARER_TOKEN: 'secret-token' }, clear: [], revision: 0 },
      NOW,
      allow,
    );
    const rotated = {
      ...env,
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    };
    expect((await effectiveConfig(db, rotated, WS)).status).toBe('unreadable');
    expect(
      await resetSettings(db, rotated, WS, NOW, 1, () =>
        Promise.resolve(false),
      ),
    ).toBe('forbidden');
    expect((await effectiveConfig(db, rotated, WS)).status).toBe('unreadable');
    expect(await resetSettings(db, rotated, WS, NOW, 0, allow.authorize)).toBe(
      'conflict',
    );
    expect(await resetSettings(db, rotated, WS, NOW, 1, allow.authorize)).toBe(
      'ok',
    );
    expect(await effectiveConfig(db, rotated, WS)).toMatchObject({
      status: 'ok',
      revision: 2,
    });
  });

  it('asks for authorization for any submitted key, so a guess cannot be checked, and writes nothing when refused', async () => {
    await writeSettings(
      db,
      env,
      WS,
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
      await writeSettings(
        db,
        env,
        WS,
        { set: {}, clear: [], revision: 1 },
        NOW,
        {
          authorize: refuse,
        },
      ),
    ).toBe('ok');
    expect(asked).toBe(0);
    expect(
      await writeSettings(
        db,
        env,
        WS,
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
        WS,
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
        WS,
        { set: { GITHUB_TOKEN: 'gh' }, clear: [], revision: 1 },
        NOW,
        allow,
      ),
    ).toBe('ok');
    expect(await settingsRevision(db, WS)).toBe(1);
    expect(await readSettings(db, KEY, WS)).toMatchObject({
      secrets: { GITHUB_TOKEN: 'gh' },
      revision: 1,
    });
  });

  it('uses operator settings and defaults when nothing is stored', async () => {
    expect(await effectiveConfig(db, env, WS)).toMatchObject({
      status: 'ok',
      revision: 0,
    });
  });
});

describe('workspace binding and the legacy re-bind', () => {
  const LEGACY_AT = new Date('2026-09-01T08:00:00Z');
  const OTHER = '00000000-0000-4000-8000-0000000000aa';

  async function storeLegacy(value: string) {
    await db.insert(workspaceSettings).values({
      workspaceId: WS,
      value,
      revision: 5,
      updatedAt: LEGACY_AT,
      legacyContext: LEGACY_SETTINGS_PROVENANCE,
    });
    return value;
  }

  async function storedRow(workspaceId = WS) {
    const [row] = await db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, workspaceId));
    return row;
  }

  async function newRoute(outputConfig: string) {
    const [project] = await db
      .insert(projects)
      .values({ workspaceId: WS, name: 'Zuripay', description: 'Payments' })
      .returning({ id: projects.id });
    if (project === undefined) throw new Error('no project');
    const [route] = await db
      .insert(routes)
      .values({
        projectId: project.id,
        match: { label: 'bug' },
        outputType: 'webhook',
        outputConfig,
      })
      .returning({ id: routes.id });
    if (route === undefined) throw new Error('no route');
    return route.id;
  }

  async function routeConfig(id: string) {
    const [row] = await db
      .select({ outputConfig: routes.outputConfig })
      .from(routes)
      .where(eq(routes.id, id));
    return row?.outputConfig;
  }

  beforeEach(async () => {
    await db.delete(projects);
    await db.delete(workspaces).where(eq(workspaces.id, OTHER));
  });

  it('seals saves and resets to this workspace only', async () => {
    await writeSettings(
      db,
      env,
      WS,
      {
        set: { GITHUB_TOKEN: 'gh', BRIEF_TIME: '07:30' },
        clear: [],
        revision: 0,
      },
      NOW,
      allow,
    );
    const sealed = (await storedRow())?.value ?? '';
    expect(decryptBound(sealed, KEY, workspaceSettingsContext(WS))).toContain(
      'gh',
    );
    expect(() =>
      decryptBound(sealed, KEY, workspaceSettingsContext(OTHER)),
    ).toThrow();
    expect(() => decryptBound(sealed, KEY, LEGACY_SETTINGS_CONTEXT)).toThrow();
    await db.insert(workspaces).values({ id: OTHER, name: 'Other' });
    await db.insert(workspaceSettings).values({
      workspaceId: OTHER,
      value: sealed,
      revision: 1,
      updatedAt: NOW,
    });
    expect((await readSettings(db, KEY, OTHER)).status).toBe('unreadable');
    expect(await resetSettings(db, env, WS, NOW, 1, allow.authorize)).toBe(
      'ok',
    );
    expect(
      decryptBound(
        (await storedRow())?.value ?? '',
        KEY,
        workspaceSettingsContext(WS),
      ),
    ).toBe('{}');
    expect((await storedRow())?.options).toEqual({});
  });

  it('reads a copied legacy row as unreadable until it is re-bound', async () => {
    await storeLegacy(
      encryptBound(
        JSON.stringify({ GITHUB_TOKEN: 'gh' }),
        KEY,
        LEGACY_SETTINGS_CONTEXT,
      ),
    );
    expect(await readSettings(db, KEY, WS)).toEqual({
      status: 'unreadable',
      revision: 5,
    });
    expect(await workspaceState(db, KEY, WS, validRoute)).toBe(
      'settings-unreadable',
    );
  });

  it.each([
    [
      'a v2 instance row',
      () =>
        encryptBound(
          JSON.stringify({
            GITHUB_TOKEN: 'gh',
            BLUESKY_HANDLE: 'me.bsky.social',
          }),
          KEY,
          LEGACY_SETTINGS_CONTEXT,
        ),
    ],
    [
      'a v1 row',
      () =>
        encryptSecret(
          JSON.stringify({
            GITHUB_TOKEN: 'gh',
            BLUESKY_HANDLE: 'me.bsky.social',
          }),
          KEY,
        ),
    ],
  ])(
    're-binds %s once, keeping values, revision and time',
    async (label, legacy) => {
      await storeLegacy(legacy());
      const outcomes = await Promise.all([
        rebindWorkspace(db, env, WS, validRoute),
        rebindWorkspace(db, env, WS, validRoute),
      ]);
      expect(outcomes, label).toEqual(['ok', 'ok']);
      const row = await storedRow();
      expect(row).toMatchObject({
        revision: 5,
        updatedAt: LEGACY_AT,
        legacyContext: null,
      });
      expect(await readSettings(db, KEY, WS)).toEqual({
        status: 'ok',
        secrets: { GITHUB_TOKEN: 'gh' },
        options: { BLUESKY_HANDLE: 'me.bsky.social' },
        revision: 5,
      });
      expect(await rebindWorkspace(db, env, WS, validRoute)).toBe('ok');
      expect((await storedRow())?.value).toBe(row?.value);
      expect(await workspaceState(db, KEY, WS, validRoute)).toBe('ready');
    },
  );

  it('leaves a corrupt, invalid, foreign-key, unknown-format or keyless row untouched', async () => {
    const cases: [string, NodeJS.ProcessEnv, string][] = [
      [encryptSecret('not json', KEY), env, 'unreadable'],
      [
        encryptSecret(JSON.stringify({ DATABASE_URL: 'postgres://x/db' }), KEY),
        env,
        'unreadable',
      ],
      [
        encryptSecret(
          JSON.stringify({ GITHUB_TOKEN: 'gh' }),
          randomBytes(32).toString('base64'),
        ),
        env,
        'unreadable',
      ],
      ['v3.a.b.c', env, 'unreadable'],
      [
        encryptSecret(JSON.stringify({ GITHUB_TOKEN: 'gh' }), KEY),
        { ...env, ENCRYPTION_KEY: undefined },
        'no-key',
      ],
    ];
    for (const [value, rebindEnv, outcome] of cases) {
      await db.delete(workspaceSettings);
      await storeLegacy(value);
      expect(await rebindWorkspace(db, rebindEnv, WS, validRoute)).toBe(
        outcome,
      );
      expect(await storedRow()).toMatchObject({
        value,
        revision: 5,
        updatedAt: LEGACY_AT,
        legacyContext: LEGACY_SETTINGS_PROVENANCE,
      });
      expect(
        await workspaceState(db, rebindEnv.ENCRYPTION_KEY, WS, validRoute),
      ).toBe(outcome === 'no-key' ? 'locked' : 'settings-unreadable');
    }
  });

  it('re-binds a legacy route to its workspace and id, and keeps a corrupt one', async () => {
    const config = JSON.stringify({ kind: 'webhook', url: 'https://x.test' });
    const good = await newRoute(encryptSecret(config, KEY));
    const broken = await newRoute(
      encryptSecret(config, randomBytes(32).toString('base64')),
    );
    const brokenBefore = await routeConfig(broken);
    expect(await rebindWorkspace(db, env, WS, validRoute)).toBe('unreadable');
    expect(
      decryptBound(
        (await routeConfig(good)) ?? '',
        KEY,
        routeContext(WS, good),
      ),
    ).toBe(config);
    const rebound = (await routeConfig(good)) ?? '';
    expect(() =>
      decryptBound(rebound, KEY, routeContext(WS, broken)),
    ).toThrow();
    expect(await routeConfig(broken)).toBe(brokenBefore);
    expect(await workspaceState(db, KEY, WS, validRoute)).toBe(
      'routes-unreadable',
    );
    await db.delete(routes).where(eq(routes.id, broken));
    expect(await workspaceState(db, KEY, WS, validRoute)).toBe('ready');
  });

  it.each([
    ['null', 'null'],
    ['an empty object', '{}'],
    ['settings JSON', JSON.stringify({ GITHUB_TOKEN: 'gh' })],
  ])(
    'keeps a legacy route whose payload is %s and never calls it ready',
    async (label, payload) => {
      const id = await newRoute(encryptSecret(payload, KEY));
      const before = await routeConfig(id);
      expect(await rebindWorkspace(db, env, WS, validRoute), label).toBe(
        'unreadable',
      );
      expect(await routeConfig(id)).toBe(before);
      expect(await workspaceState(db, KEY, WS, validRoute)).toBe(
        'routes-unreadable',
      );
    },
  );

  it('authenticates bound routes against their own workspace and id', async () => {
    const config = JSON.stringify({ kind: 'webhook', url: 'https://x.test' });
    const first = await newRoute(encryptSecret(config, KEY));
    const second = await newRoute(encryptSecret(config, KEY));
    expect(await rebindWorkspace(db, env, WS, validRoute)).toBe('ok');
    expect(await workspaceState(db, KEY, WS, validRoute)).toBe('ready');
    const valid = (await routeConfig(first)) ?? '';
    const parts = valid.split('.');
    const cases = [
      ['another route id', encryptBound(config, KEY, routeContext(WS, second))],
      [
        'another workspace',
        encryptBound(config, KEY, routeContext(OTHER, first)),
      ],
      [
        'another key',
        encryptBound(
          config,
          randomBytes(32).toString('base64'),
          routeContext(WS, first),
        ),
      ],
      [
        'a changed payload',
        [...parts.slice(0, 3), Buffer.from('x').toString('base64')].join('.'),
      ],
      ['a malformed envelope', 'v2.garbage'],
    ];
    for (const [label, value] of cases) {
      await db
        .update(routes)
        .set({ outputConfig: value })
        .where(eq(routes.id, first));
      expect(await rebindWorkspace(db, env, WS, validRoute), label).toBe('ok');
      expect(await routeConfig(first), label).toBe(value);
      expect(await workspaceState(db, KEY, WS, validRoute), label).toBe(
        'routes-unreadable',
      );
    }
    await db
      .update(routes)
      .set({ outputConfig: valid })
      .where(eq(routes.id, first));
    expect(await workspaceState(db, KEY, WS, validRoute)).toBe('ready');
    expect(await routeConfig(first)).toBe(valid);
  });

  it('reports a suspended workspace and a keyless one with saved data', async () => {
    await writeSettings(
      db,
      env,
      WS,
      { set: { GITHUB_TOKEN: 'gh' }, clear: [], revision: 0 },
      NOW,
      allow,
    );
    expect(await workspaceState(db, undefined, WS, validRoute)).toBe('locked');
    await db
      .update(workspaces)
      .set({ status: 'suspended' })
      .where(eq(workspaces.id, WS));
    try {
      expect(await workspaceState(db, KEY, WS, validRoute)).toBe('suspended');
      expect(await workspaceState(db, KEY, OTHER, validRoute)).toBe('missing');
    } finally {
      await db
        .update(workspaces)
        .set({ status: 'active' })
        .where(eq(workspaces.id, WS));
    }
  });

  it('stops X only in the workspace whose token was cleared', async () => {
    await db.insert(workspaces).values({ id: OTHER, name: 'Other' });
    const [mine, theirs] = await db
      .insert(projects)
      .values([
        { workspaceId: WS, name: 'Mine', description: 'm' },
        { workspaceId: OTHER, name: 'Theirs', description: 't' },
      ])
      .returning({ id: projects.id });
    if (mine === undefined || theirs === undefined)
      throw new Error('no project');
    await db.insert(sources).values([
      { projectId: mine.id, type: 'x', enabled: true, pollIntervalMinutes: 30 },
      {
        projectId: theirs.id,
        type: 'x',
        enabled: true,
        pollIntervalMinutes: 30,
      },
    ]);
    await writeSettings(
      db,
      env,
      WS,
      { set: { X_BEARER_TOKEN: 'x' }, clear: [], revision: 0 },
      NOW,
      allow,
    );
    await writeSettings(
      db,
      env,
      WS,
      { set: {}, clear: ['X_BEARER_TOKEN'], revision: 1 },
      NOW,
      allow,
    );
    const rows = await db
      .select({ projectId: sources.projectId, enabled: sources.enabled })
      .from(sources);
    expect(rows.find((row) => row.projectId === mine.id)?.enabled).toBe(false);
    expect(rows.find((row) => row.projectId === theirs.id)?.enabled).toBe(true);
  });
});
