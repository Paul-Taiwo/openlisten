import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  loadBootstrapConfig,
  runMigrations,
  schema,
  sealSettings,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
} from '@openlisten/core/testing';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { runtimeConfig } from '../lib/server/runtimeConfig.ts';
import { ownerContext } from './fakes/ownerContext.ts';

const { mockServerDb } = vi.hoisted(() => ({ mockServerDb: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => loadBootstrapConfig(process.env),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));

const KEY = randomBytes(32).toString('base64');
const { workspaceSettings } = schema;

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
  await initializeSettings(db);
});

beforeEach(async () => {
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  vi.stubEnv('LOG_LEVEL', 'silent');
  await db.delete(workspaceSettings);
  await db.insert(workspaceSettings).values({
    workspaceId: DEFAULT_WORKSPACE_ID,
    value: sealSettings({ GITHUB_TOKEN: 'gh' }, KEY, DEFAULT_WORKSPACE_ID),
    revision: 2,
    updatedAt: new Date('2026-09-01T08:00:00Z'),
  });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.$client.end();
  await testDb.drop();
});

function contextFor(workspaceId: string) {
  return { ...ownerContext, workspaceId };
}

describe('settings access', () => {
  it('reads the workspace’s saved settings', async () => {
    const config = await runtimeConfig(contextFor(DEFAULT_WORKSPACE_ID));
    if (config.status !== 'ok') throw new Error(config.status);

    expect(config.config.GITHUB_TOKEN).toBe('gh');
  });

  it('treats saved settings as unreadable without a key', async () => {
    vi.stubEnv('ENCRYPTION_KEY', '');

    expect((await runtimeConfig(contextFor(DEFAULT_WORKSPACE_ID))).status).toBe(
      'unreadable',
    );
  });

  it('reads nothing for an unknown workspace', async () => {
    expect((await runtimeConfig(contextFor(randomUUID()))).status).toBe(
      'unreadable',
    );
  });
});
