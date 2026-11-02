import { randomBytes } from 'node:crypto';

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { projects } from '../src/db/schema.ts';
import { createLogger } from '../src/logger/createLogger.ts';
import { verifyProjectHandles } from '../src/packs/verifyProjectHandles.ts';
import { writeSettings } from '../src/settings/writeSettings.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import type { Db, HandleVerification, TestDatabase } from '../src/types.ts';

const { mockCheck, mockWorkspaceFetch } = vi.hoisted(() => ({
  mockCheck: vi.fn<HandleVerification['check']>(),
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
}));

vi.mock('../src/network/workspaceFetch.ts', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../src/network/workspaceFetch.ts')>();
  mockWorkspaceFetch.mockImplementation(actual.workspaceFetch);
  return { workspaceFetch: mockWorkspaceFetch };
});

const KEY = randomBytes(32).toString('base64');
const NOW = new Date('2026-10-16T09:00:00Z');
const env = { ...testEnv(), ENCRYPTION_KEY: KEY };
const logger = createLogger({ name: 'test', level: 'silent' });
let testDb: TestDatabase;
let db: Db;
let projectId: string;

function verify(database: Db, id = projectId) {
  return verifyProjectHandles({
    db: database,
    env,
    projectId: id,
    packs: [],
    check: mockCheck,
    logger,
    now: () => NOW,
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  const [project] = await db
    .insert(projects)
    .values({ workspaceId: DEFAULT_WORKSPACE_ID, name: 'p', description: 'd' })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('no project');
  projectId = project.id;
});

beforeEach(() => {
  mockCheck.mockReset();
  mockCheck.mockResolvedValue({ checked: 0, costUsd: 0 });
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('verifyProjectHandles', () => {
  it('refuses without a saved token, before any lookup', async () => {
    await initializeSettings(db, env);
    await expect(verify(db)).rejects.toThrow('X bearer token');
    expect(mockCheck).not.toHaveBeenCalled();
  });

  it('uses the workspace token, price and timeout, ignoring product env', async () => {
    await writeSettings(
      db,
      env,
      DEFAULT_WORKSPACE_ID,
      {
        set: {
          X_BEARER_TOKEN: 'invented-token',
          X_PRICE_PER_USER_READ: '0.02',
        },
        clear: [],
        revision: 1,
      },
      NOW,
      { authorize: () => Promise.resolve(true) },
    );
    process.env.X_BEARER_TOKEN = 'env-token';
    try {
      await verify(db);
    } finally {
      delete process.env.X_BEARER_TOKEN;
    }
    expect(mockCheck).toHaveBeenCalledOnce();
    expect(mockCheck.mock.calls[0]?.[1]).toMatchObject({
      bearerToken: 'invented-token',
      pricePerUserRead: 0.02,
    });
    expect(
      mockWorkspaceFetch.mock.calls.map(([, workspaceId, purpose]) => [
        workspaceId,
        purpose,
      ]),
    ).toEqual([[DEFAULT_WORKSPACE_ID, 'credentialed']]);
    expect(mockCheck.mock.calls[0]?.[1].fetch).toBe(
      mockWorkspaceFetch.mock.results[0]?.value,
    );
  });

  it('refuses a sample project before any lookup', async () => {
    const [sample] = await db
      .insert(projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'sample',
        description: 'd',
        sample: true,
      })
      .returning({ id: projects.id });
    if (sample === undefined) throw new Error('no project');
    await expect(verify(db, sample.id)).rejects.toThrow(
      '--project must identify an existing project',
    );
    expect(mockCheck).not.toHaveBeenCalled();
  });
});
