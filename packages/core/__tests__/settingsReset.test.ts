import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  DEFAULT_WORKSPACE_ID,
  INVALID_ARGS_EXIT_CODE,
  LEGACY_SETTINGS_CONTEXT,
  LEGACY_SETTINGS_PROVENANCE,
  WORKSPACE_SETTINGS_RESET,
  WORKSPACE_SETTINGS_TARGET,
} from '../src/constants.ts';
import { decryptBound } from '../src/crypto/decryptBound.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { workspaceSettingsContext } from '../src/crypto/workspaceSettingsContext.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  instanceSettings,
  mentions,
  projects,
  routes,
  securityEvents,
  sources,
  workspaceSettings,
  workspaces,
} from '../src/db/schema.ts';
import { importSettings } from '../src/settings/importSettings.ts';
import { lockSettings } from '../src/settings/lockSettings.ts';
import { readSettings } from '../src/settings/readSettings.ts';
import { resetEligibility } from '../src/settings/resetEligibility.ts';
import { resetSettings } from '../src/settings/resetSettings.ts';
import { sealSettings } from '../src/settings/sealSettings.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import type { Db, TestDatabase } from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const OLD_KEY = randomBytes(32).toString('base64');
const WS = DEFAULT_WORKSPACE_ID;
const OTHER = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-10-16T20:00:00Z');
const LOCK_WAIT_POLLS = 100;
const LOCK_WAIT_POLL_MS = 20;
const tsx = fileURLToPath(
  new URL('../../../node_modules/.bin/tsx', import.meta.url),
);
const script = fileURLToPath(
  new URL('../src/scripts/settingsReset.ts', import.meta.url),
);
const run = promisify(execFile);
const exitSchema = z.object({
  code: z.number(),
  stdout: z.string(),
  stderr: z.string(),
});
let testDb: TestDatabase;
let db: Db;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db, { ...testEnv(), ENCRYPTION_KEY: KEY });
  await db.insert(workspaces).values({ id: OTHER, name: 'Other' });
});

beforeEach(async () => {
  await db.delete(workspaceSettings);
  await db.delete(securityEvents);
  await db.delete(projects);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

async function store(
  value: string,
  options: Record<string, unknown> = {},
  legacyContext: string | null = null,
  workspaceId = WS,
) {
  await db.insert(workspaceSettings).values({
    workspaceId,
    value,
    options,
    revision: 3,
    updatedAt: NOW,
    legacyContext,
  });
}

async function rowOf(workspaceId = WS) {
  const [row] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId));
  return row;
}

async function xProject(workspaceId: string) {
  const [project] = await db
    .insert(projects)
    .values({ workspaceId, name: `P ${randomUUID()}`, description: 'd' })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('no project');
  await db.insert(sources).values({
    projectId: project.id,
    type: 'x',
    enabled: true,
    pollIntervalMinutes: 30,
  });
  return project.id;
}

async function xEnabled(projectId: string) {
  const [row] = await db
    .select({ enabled: sources.enabled })
    .from(sources)
    .where(eq(sources.projectId, projectId));
  return row?.enabled;
}

async function untilWaitingOnLock() {
  for (let poll = 0; poll < LOCK_WAIT_POLLS; poll += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`,
    );
    if (row !== undefined && row.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_POLL_MS));
  }
  throw new Error('reset never waited on the settings lock');
}

function cli(args: string[], overrides: NodeJS.ProcessEnv = {}) {
  return run(tsx, [script, ...args], {
    env: {
      PATH: process.env.PATH,
      DATABASE_URL: testDb.url,
      REDIS_URL: process.env.REDIS_URL,
      ENCRYPTION_KEY: KEY,
      LOG_FORMAT: 'json',
      ...overrides,
    },
  }).then(
    ({ stdout, stderr }) => ({ code: 0, output: stdout + stderr }),
    (error: unknown) => {
      const failed = exitSchema.parse(error);
      return { code: failed.code, output: failed.stdout + failed.stderr };
    },
  );
}

async function exitOf(args: string[], overrides: NodeJS.ProcessEnv = {}) {
  return (await cli(args, overrides)).code;
}

describe('resetEligibility', () => {
  it.each([
    [
      'a row sealed with another key',
      () => store(sealSettings({ GITHUB_TOKEN: 'gh' }, OLD_KEY, WS)),
    ],
    ['corrupt ciphertext', () => store('v2.not.readable.here')],
    [
      'a locally invalid stored value',
      () =>
        store(sealSettings({}, KEY, WS), {
          OLLAMA_BASE_URL: 'file:///etc/passwd',
        }),
    ],
    [
      'a legacy row the current key cannot open',
      () =>
        store(
          encryptBound('{}', OLD_KEY, LEGACY_SETTINGS_CONTEXT),
          {},
          LEGACY_SETTINGS_PROVENANCE,
        ),
    ],
  ])('allows a reset of %s', async (label, seed) => {
    await seed();
    expect(await resetEligibility(db, KEY, WS), label).toEqual({
      status: 'eligible',
      revision: 3,
    });
  });

  it('refuses a missing row, a healthy row and a legacy row the current key can open', async () => {
    expect((await resetEligibility(db, KEY, WS)).status).toBe('missing');
    await store(sealSettings({ GITHUB_TOKEN: 'gh' }, KEY, WS));
    expect((await resetEligibility(db, KEY, WS)).status).toBe('healthy');
    await db.delete(workspaceSettings);
    await store(
      encryptBound(
        JSON.stringify({ GITHUB_TOKEN: 'gh' }),
        KEY,
        LEGACY_SETTINGS_CONTEXT,
      ),
      {},
      LEGACY_SETTINGS_PROVENANCE,
    );
    expect((await resetEligibility(db, KEY, WS)).status).toBe('legacy');
  });

  it('keeps a healthy workspace row ineligible while the operator settings are invalid', async () => {
    await store(sealSettings({ GITHUB_TOKEN: 'gh' }, KEY, WS));
    const [operator] = await db.select().from(instanceSettings);
    if (operator === undefined) throw new Error('no instance settings');
    await db.update(instanceSettings).set({ value: '{"broken"' });
    try {
      expect((await resetEligibility(db, KEY, WS)).status).toBe('healthy');
    } finally {
      await db.update(instanceSettings).set({ value: operator.value });
    }
  });
});

describe('resetSettings', () => {
  it('clears keys and defaults, stops X in this workspace only, and records one audit event', async () => {
    await store(sealSettings({ GITHUB_TOKEN: 'gh' }, OLD_KEY, WS), {
      BRIEF_TIME: '07:30',
    });
    const theirs = sealSettings({ GITHUB_TOKEN: 'theirs' }, OLD_KEY, OTHER);
    await store(theirs, {}, null, OTHER);
    const mine = await xProject(WS);
    const other = await xProject(OTHER);
    const [route] = await db
      .insert(routes)
      .values({
        projectId: mine,
        match: {},
        outputType: 'webhook',
        outputConfig: 'v2.unreadable.route.config',
      })
      .returning();

    expect(await resetSettings(db, KEY, WS, 3, NOW)).toBe('ok');

    const row = await rowOf();
    expect(row).toMatchObject({
      options: {},
      revision: 4,
      legacyContext: null,
    });
    expect(
      decryptBound(row?.value ?? '', KEY, workspaceSettingsContext(WS)),
    ).toBe('{}');
    expect(await xEnabled(mine)).toBe(false);
    expect(await xEnabled(other)).toBe(true);
    expect((await rowOf(OTHER))?.value).toBe(theirs);
    expect(await db.select().from(routes)).toEqual([route]);
    expect(await db.select().from(securityEvents)).toMatchObject([
      {
        actorUserId: null,
        workspaceId: WS,
        operation: WORKSPACE_SETTINGS_RESET,
        result: 'ok',
        targetType: WORKSPACE_SETTINGS_TARGET,
        targetId: WS,
      },
    ]);
    expect(await resetSettings(db, KEY, WS, 4, NOW)).toBe('not-eligible');
    expect(await db.select().from(securityEvents)).toHaveLength(1);
  });

  it.each([
    [
      'conflict',
      'the row changed but is still unreadable',
      sql`${workspaceSettings.revision} + 1`,
      'v2.still.not.readable',
    ],
    [
      'not-eligible',
      'the row was repaired',
      sql`${workspaceSettings.revision} + 1`,
      null,
    ],
  ])(
    'returns %s when %s while the reset waited on the settings lock',
    async (outcome, label, revision, value) => {
      await store('v2.not.readable.here');
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let locked: () => void = () => undefined;
      const holding = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const holder = db.transaction(async (tx) => {
        await lockSettings(tx, WS);
        await tx
          .update(workspaceSettings)
          .set({ revision, value: value ?? sealSettings({}, KEY, WS) })
          .where(eq(workspaceSettings.workspaceId, WS));
        locked();
        await gate;
      });
      await holding;
      const pending = resetSettings(db, KEY, WS, 3, NOW);
      await untilWaitingOnLock();
      release();
      await holder;
      expect(await pending, label).toBe(outcome);
      expect((await rowOf())?.revision).toBe(4);
      expect(await db.select().from(securityEvents)).toEqual([]);
    },
  );

  it('rolls the reset back when the audit event cannot be written', async () => {
    const sealed = sealSettings({ GITHUB_TOKEN: 'gh' }, OLD_KEY, WS);
    await store(sealed);
    const mine = await xProject(WS);
    await db.execute(sql`
      create function refuse_audit() returns trigger language plpgsql as
      $$ begin raise exception 'audit refused'; end $$`);
    await db.execute(sql`
      create trigger refuse_audit before insert on security_events
      for each row execute function refuse_audit()`);
    try {
      await expect(resetSettings(db, KEY, WS, 3, NOW)).rejects.toThrow();
      expect(await rowOf()).toMatchObject({ value: sealed, revision: 3 });
      expect(await xEnabled(mine)).toBe(true);
    } finally {
      await db.execute(sql`drop trigger refuse_audit on security_events`);
      await db.execute(sql`drop function refuse_audit()`);
    }
  });
});

describe('pnpm settings:reset', () => {
  it('refuses missing, contradictory or unknown flags before touching anything', async () => {
    await store('v2.not.readable.here');
    const codes = await Promise.all([
      exitOf([]),
      exitOf(['--workspace', WS]),
      exitOf(['--workspace', WS, '--dry-run', '--yes']),
      exitOf(['--workspace', 'not-a-uuid', '--yes']),
      exitOf(['--workspace', WS, '--yes', '--all']),
    ]);
    expect(codes).toEqual(Array(codes.length).fill(INVALID_ARGS_EXIT_CODE));
    expect((await rowOf())?.revision).toBe(3);
  });

  it('checks arguments before the environment, and refuses a bad environment before connecting', async () => {
    await store('v2.not.readable.here');
    const broken = { DATABASE_URL: 'not a url' };
    expect(
      await Promise.all([
        exitOf(['--workspace', WS, '--dry-run', 'extra']),
        exitOf(['--workspace', WS, '--bogus'], broken),
        exitOf(['--workspace', WS], broken),
        exitOf(['--workspace', WS, '--dry-run'], broken),
      ]),
    ).toEqual([
      INVALID_ARGS_EXIT_CODE,
      INVALID_ARGS_EXIT_CODE,
      INVALID_ARGS_EXIT_CODE,
      1,
    ]);
    expect((await rowOf())?.revision).toBe(3);
  });

  it('logs no error text, query or values when the reset fails, and rolls it back', async () => {
    const sentinel = 'sentinel-secret-7f3a';
    await store(`v2.${sentinel}.cipher.text`);
    await db.execute(
      sql.raw(`
      create function refuse_reset() returns trigger language plpgsql as
      $$ begin raise exception '${sentinel} refused'; end $$`),
    );
    await db.execute(sql`
      create trigger refuse_reset before update on workspace_settings
      for each row execute function refuse_reset()`);
    try {
      const { code, output } = await cli(['--workspace', WS, '--yes']);
      expect(code).toBe(1);
      expect(output).not.toContain(sentinel);
      expect(output).not.toContain('v2.');
      expect(output).not.toMatch(/update|params|workspace_settings/i);
      expect((await rowOf())?.revision).toBe(3);
      expect(await db.select().from(securityEvents)).toEqual([]);
    } finally {
      await db.execute(sql`drop trigger refuse_reset on workspace_settings`);
      await db.execute(sql`drop function refuse_reset()`);
    }
  });

  it('refuses without an encryption key, and refuses healthy settings even when a route cannot be read', async () => {
    await store('v2.not.readable.here');
    expect(
      await exitOf(['--workspace', WS, '--yes'], { ENCRYPTION_KEY: '' }),
    ).toBe(1);
    await db.delete(workspaceSettings);
    await store(sealSettings({ GITHUB_TOKEN: 'gh' }, KEY, WS));
    await db.insert(routes).values({
      projectId: await xProject(WS),
      match: {},
      outputType: 'webhook',
      outputConfig: 'v2.unreadable.route.config',
    });
    expect(await exitOf(['--workspace', WS, '--yes'])).toBe(1);
    expect((await rowOf())?.revision).toBe(3);
    expect(await db.select().from(securityEvents)).toEqual([]);
  });

  it('plans without writing, resets only with --yes, and refuses a second reset', async () => {
    await store('v2.not.readable.here');
    expect(await exitOf(['--workspace', WS, '--dry-run'])).toBe(0);
    expect((await rowOf())?.revision).toBe(3);
    expect(await db.select().from(securityEvents)).toEqual([]);
    expect(await exitOf(['--workspace', WS, '--yes'])).toBe(0);
    expect((await rowOf())?.revision).toBe(4);
    expect(await exitOf(['--workspace', WS, '--yes'])).toBe(1);
    expect(await exitOf(['--workspace', OTHER, '--dry-run'])).toBe(1);
    expect(await db.select().from(securityEvents)).toHaveLength(1);
  });
});

describe('reset before the first import', () => {
  let fresh: TestDatabase;
  let freshDb: Db;

  beforeAll(async () => {
    fresh = await createTestDatabase();
    await runMigrations(fresh.url);
    freshDb = createDb(fresh.url);
  });

  afterAll(async () => {
    await freshDb.$client.end();
    await fresh.drop();
  });

  it('lets the import seal .env keys under the new key, keeping projects and history', async () => {
    await freshDb.insert(workspaceSettings).values({
      workspaceId: WS,
      value: encryptBound('{}', OLD_KEY, LEGACY_SETTINGS_CONTEXT),
      revision: 3,
      updatedAt: NOW,
      legacyContext: LEGACY_SETTINGS_PROVENANCE,
    });
    const [project] = await freshDb
      .insert(projects)
      .values({ workspaceId: WS, name: 'Zuripay', description: 'payments' })
      .returning({ id: projects.id });
    if (project === undefined) throw new Error('no project');
    const [mention] = await freshDb
      .insert(mentions)
      .values({
        projectId: project.id,
        sourceType: 'hn',
        externalId: randomUUID(),
        url: 'https://news.ycombinator.com/item?id=1',
        text: 'zuripay debit me twice',
        createdAt: NOW,
        contentHash: randomUUID(),
      })
      .returning({ id: mentions.id });
    const env = { ...testEnv(), ENCRYPTION_KEY: KEY, GITHUB_TOKEN: 'gh' };
    const options = { dryRun: false, now: NOW, limits: {} };
    expect((await importSettings(freshDb, env, options)).status).toBe(
      'refused',
    );

    expect(await resetSettings(freshDb, KEY, WS, 3, NOW)).toBe('ok');
    const [pending] = await freshDb.select().from(instanceSettings);
    expect(pending?.envImportedAt ?? null).toBeNull();
    expect((await importSettings(freshDb, env, options)).status).toBe('done');

    expect(await readSettings(freshDb, KEY, WS)).toMatchObject({
      status: 'ok',
      secrets: { GITHUB_TOKEN: 'gh' },
    });
    const [imported] = await freshDb.select().from(instanceSettings);
    expect(imported?.envImportedAt).not.toBeNull();
    expect(await freshDb.select({ id: projects.id }).from(projects)).toEqual([
      project,
    ]);
    expect(await freshDb.select({ id: mentions.id }).from(mentions)).toEqual([
      mention,
    ]);
  });
});
