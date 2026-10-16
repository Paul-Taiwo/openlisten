import { randomBytes } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  LEGACY_SETTINGS_PROVENANCE,
  createDb,
  createLogger,
  encryptSecret,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { IMPORT_REQUIRED } from '../src/constants.ts';
import { loadSettings } from '../src/settings/loadSettings.ts';

const KEY = randomBytes(32).toString('base64');
const logger = createLogger({ name: 'test', level: 'silent' });
let testDb: TestDatabase;
let db: Db;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('loadSettings', () => {
  const env = { ...testEnv(), ENCRYPTION_KEY: KEY };
  const OTHER = '00000000-0000-4000-8000-0000000000aa';

  beforeEach(async () => {
    await db.delete(schema.workspaceSettings);
    await db.delete(schema.workspaces).where(eq(schema.workspaces.id, OTHER));
    await db
      .update(schema.workspaces)
      .set({ status: 'active' })
      .where(eq(schema.workspaces.id, DEFAULT_WORKSPACE_ID));
  });

  async function storeLegacy(value: string) {
    await db.insert(schema.workspaceSettings).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      value,
      revision: 3,
      updatedAt: new Date('2026-09-01T08:00:00Z'),
      legacyContext: LEGACY_SETTINGS_PROVENANCE,
    });
  }

  it('re-binds the one workspace before handing the worker its first config', async () => {
    await storeLegacy(
      encryptSecret(JSON.stringify({ GITHUB_TOKEN: 'gh-legacy' }), KEY),
    );
    const { workspaceId, loaded } = await loadSettings(db, env, logger);
    expect(workspaceId).toBe(DEFAULT_WORKSPACE_ID);
    if (loaded.status !== 'ok') throw new Error(loaded.status);
    expect(loaded.revision).toBe(3);
    expect(loaded.config.GITHUB_TOKEN).toBe('gh-legacy');
  });

  it('refuses to start before the settings import', async () => {
    const fresh = await createTestDatabase();
    await runMigrations(fresh.url);
    const freshDb = createDb(fresh.url);
    try {
      await expect(loadSettings(freshDb, env, logger)).rejects.toThrow(
        IMPORT_REQUIRED,
      );
    } finally {
      await freshDb.$client.end();
      await fresh.drop();
    }
  });

  it('refuses to start with a second workspace, a suspended one or unreadable secrets', async () => {
    await db.insert(schema.workspaces).values({ id: OTHER, name: 'Other' });
    await expect(loadSettings(db, env, logger)).rejects.toThrow('found 2');
    await db.delete(schema.workspaces).where(eq(schema.workspaces.id, OTHER));
    await db
      .update(schema.workspaces)
      .set({ status: 'suspended' })
      .where(eq(schema.workspaces.id, DEFAULT_WORKSPACE_ID));
    await expect(loadSettings(db, env, logger)).rejects.toThrow('not ready');
    await db
      .update(schema.workspaces)
      .set({ status: 'active' })
      .where(eq(schema.workspaces.id, DEFAULT_WORKSPACE_ID));
    await storeLegacy(encryptSecret('not json', KEY));
    await expect(loadSettings(db, env, logger)).rejects.toThrow('not ready');
  });

  it('starts locked without a key when secrets exist, and refuses an unreadable route', async () => {
    const [project] = await db
      .insert(schema.projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Zuripay',
        description: 'Payments',
      })
      .returning({ id: schema.projects.id });
    if (project === undefined) throw new Error('no project');
    try {
      await db.insert(schema.routes).values({
        projectId: project.id,
        match: {},
        outputType: 'slack',
        outputConfig: encryptSecret(
          JSON.stringify({ kind: 'slack', webhookUrl: 'https://x.test' }),
          randomBytes(32).toString('base64'),
        ),
      });
      const keyless = await loadSettings(
        db,
        { ...testEnv(), ENCRYPTION_KEY: '' },
        logger,
      );
      expect(keyless.locked).toBe(true);
      await expect(loadSettings(db, env, logger)).rejects.toThrow(
        'routes-unreadable',
      );
    } finally {
      await db
        .delete(schema.projects)
        .where(eq(schema.projects.id, project.id));
    }
  });
});
