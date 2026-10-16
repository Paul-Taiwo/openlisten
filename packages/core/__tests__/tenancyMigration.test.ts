import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_WORKSPACE_ID,
  LEGACY_SETTINGS_CONTEXT,
  LEGACY_SETTINGS_PROVENANCE,
  MIGRATIONS_FOLDER,
} from '../src/constants.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { encryptSecret } from '../src/crypto/encryptSecret.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  projects,
  routes,
  settings,
  sources,
  workspaceSettings,
  workspaces,
} from '../src/db/schema.ts';
import { readSettings } from '../src/settings/readSettings.ts';
import { rebindWorkspace } from '../src/settings/rebindWorkspace.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import type { TestDatabase } from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const BEFORE_TENANCY = 18;
const AFTER_EXPANSION = 19;
const LEGACY_AT = new Date('2026-09-01T08:00:00Z');

interface Journal {
  entries: unknown[];
}

let testDb: TestDatabase;
let folder: string;

async function migrateFirst(count: number) {
  await rm(folder, { recursive: true, force: true });
  await cp(MIGRATIONS_FOLDER, folder, { recursive: true });
  const path = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(path, 'utf8')) as Journal;
  await writeFile(
    path,
    JSON.stringify({ ...journal, entries: journal.entries.slice(0, count) }),
  );
  const client = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  try {
    await migrate(drizzle({ client }), { migrationsFolder: folder });
  } finally {
    await client.end();
  }
}

async function legacyInstall() {
  const client = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  try {
    const [live] = await client<{ id: string }[]>`
      insert into projects (name, description) values ('Zuripay', 'Payments')
      returning id`;
    const [draft] = await client<{ id: string }[]>`
      insert into projects (name, description, draft)
      values ('Tallybook', 'Books', true) returning id`;
    if (live === undefined || draft === undefined)
      throw new Error('no project');
    await client`
      insert into sources (project_id, type, poll_interval_minutes, cursor)
      values (${live.id}, 'hn', 30, 'cursor-1')`;
    const settingsValue = encryptBound(
      JSON.stringify({ GITHUB_TOKEN: 'gh-legacy' }),
      KEY,
      LEGACY_SETTINGS_CONTEXT,
    );
    await client`
      insert into settings (id, value, revision, updated_at)
      values ('instance', ${settingsValue}, 7, ${LEGACY_AT})`;
    const routeValue = encryptSecret(
      JSON.stringify({ kind: 'webhook', url: 'https://x.test' }),
      KEY,
    );
    await client`
      insert into routes (project_id, match, output_type, output_config)
      values (${live.id}, '{}'::jsonb, 'webhook', ${routeValue})`;
    return { live: live.id, draft: draft.id, settingsValue };
  } finally {
    await client.end();
  }
}

beforeEach(async () => {
  testDb = await createTestDatabase();
  folder = await mkdtemp(join(tmpdir(), 'openlisten-migrations-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
  await testDb.drop();
});

describe('tenancy upgrade', () => {
  it('gives a fresh database the default workspace and nothing else', async () => {
    await runMigrations(testDb.url);
    const db = createDb(testDb.url);
    try {
      expect(await db.select().from(workspaces)).toEqual([
        expect.objectContaining({
          id: DEFAULT_WORKSPACE_ID,
          status: 'active',
        }),
      ]);
      expect(await db.select().from(workspaceSettings)).toEqual([]);
    } finally {
      await db.$client.end();
    }
  });

  it('moves a populated single-admin install into the default workspace without losing anything', async () => {
    await migrateFirst(BEFORE_TENANCY);
    const legacy = await legacyInstall();
    await runMigrations(testDb.url);
    const db = createDb(testDb.url);
    try {
      const rows = await db
        .select({ id: projects.id, workspaceId: projects.workspaceId })
        .from(projects);
      expect(rows.map((row) => row.workspaceId)).toEqual([
        DEFAULT_WORKSPACE_ID,
        DEFAULT_WORKSPACE_ID,
      ]);
      expect(rows.map((row) => row.id).sort()).toEqual(
        [legacy.live, legacy.draft].sort(),
      );
      const [source] = await db.select().from(sources);
      expect(source).toMatchObject({
        projectId: legacy.live,
        cursor: 'cursor-1',
      });
      expect(await db.select().from(workspaceSettings)).toEqual([
        {
          workspaceId: DEFAULT_WORKSPACE_ID,
          value: legacy.settingsValue,
          options: {},
          revision: 7,
          updatedAt: LEGACY_AT,
          legacyContext: LEGACY_SETTINGS_PROVENANCE,
        },
      ]);
      const [original] = await db
        .select()
        .from(settings)
        .where(eq(settings.id, 'instance'));
      expect(original?.value).toBe(legacy.settingsValue);
      const env = { ...testEnv(), ENCRYPTION_KEY: KEY };
      expect(
        await rebindWorkspace(db, env, DEFAULT_WORKSPACE_ID, () => true),
      ).toBe('ok');
      expect(await readSettings(db, KEY, DEFAULT_WORKSPACE_ID)).toEqual({
        status: 'ok',
        secrets: { GITHUB_TOKEN: 'gh-legacy' },
        options: {},
        revision: 7,
      });
      const [route] = await db.select().from(routes);
      expect(route?.outputConfig.startsWith('v2.')).toBe(true);
    } finally {
      await db.$client.end();
    }
  });

  it('rolls the whole upgrade back on an unexpected default workspace, then completes on a rerun', async () => {
    await migrateFirst(AFTER_EXPANSION);
    const legacy = await legacyInstall();
    const client = postgres(testDb.url, { max: 1, onnotice: () => undefined });
    try {
      await client`
        insert into workspaces (id, name)
        values (${DEFAULT_WORKSPACE_ID}, 'Someone else')`;
      await expect(runMigrations(testDb.url)).rejects.toThrow();
      const [project] = await client<{ workspace_id: string | null }[]>`
        select workspace_id from projects where id = ${legacy.live}`;
      expect(project?.workspace_id).toBeNull();
      const [copied] = await client<{ count: string }[]>`
        select count(*) from workspace_settings`;
      expect(copied?.count).toBe('0');
      await client`delete from workspaces where id = ${DEFAULT_WORKSPACE_ID}`;
    } finally {
      await client.end();
    }
    await runMigrations(testDb.url);
    const db = createDb(testDb.url);
    try {
      const [project] = await db
        .select({ workspaceId: projects.workspaceId })
        .from(projects)
        .where(eq(projects.id, legacy.live));
      expect(project?.workspaceId).toBe(DEFAULT_WORKSPACE_ID);
    } finally {
      await db.$client.end();
    }
  });

  it('allows one draft per workspace', async () => {
    await runMigrations(testDb.url);
    const db = createDb(testDb.url);
    const other = '00000000-0000-4000-8000-0000000000aa';
    try {
      await db.insert(workspaces).values({ id: other, name: 'Other' });
      await db.insert(projects).values([
        {
          workspaceId: DEFAULT_WORKSPACE_ID,
          name: 'A',
          description: 'a',
          draft: true,
        },
        { workspaceId: other, name: 'B', description: 'b', draft: true },
      ]);
      await expect(
        db.insert(projects).values({
          workspaceId: other,
          name: 'C',
          description: 'c',
          draft: true,
        }),
      ).rejects.toThrow();
    } finally {
      await db.$client.end();
    }
  });
});
