import { randomBytes } from 'node:crypto';

import {
  createDb,
  createLogger,
  encryptSecret,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadSettings } from '../src/settings/loadSettings.ts';

const KEY = randomBytes(32).toString('base64');
const logger = createLogger({ name: 'test', level: 'silent' });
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

describe('loadSettings', () => {
  it('upgrades a legacy row before handing the worker its first config', async () => {
    await db.insert(schema.settings).values({
      id: 'instance',
      value: encryptSecret(JSON.stringify({ GITHUB_TOKEN: 'gh-legacy' }), KEY),
      revision: 3,
      updatedAt: new Date('2026-09-01T08:00:00Z'),
    });
    const env = { ...process.env, ENCRYPTION_KEY: KEY };
    const loaded = await loadSettings(db, env, logger);
    expect(loaded).toMatchObject({ status: 'ok', revision: 3 });
    expect(loaded.config.GITHUB_TOKEN).toBe('gh-legacy');
    const [row] = await db.select().from(schema.settings);
    expect(row?.value.startsWith('v2.')).toBe(true);
  });
});
