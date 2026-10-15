import { randomBytes } from 'node:crypto';

import {
  createDb,
  encryptSecret,
  loadBootstrapConfig,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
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

const { mockServerDb } = vi.hoisted(() => ({ mockServerDb: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => loadBootstrapConfig(process.env),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));

const KEY = randomBytes(32).toString('base64');
const { settings } = schema;

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;

async function storedValue() {
  const [row] = await db.select({ value: settings.value }).from(settings);
  return row?.value;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
});

beforeEach(async () => {
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  vi.stubEnv('LOG_LEVEL', 'silent');
  globalThis.openlistenClients = undefined;
  await db.delete(settings);
  await db.insert(settings).values({
    id: 'instance',
    value: encryptSecret(JSON.stringify({ GITHUB_TOKEN: 'gh-legacy' }), KEY),
    revision: 2,
    updatedAt: new Date('2026-09-01T08:00:00Z'),
  });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.$client.end();
  await testDb.drop();
});

describe('settings access on a web-first start', () => {
  it('upgrades a legacy row before the first read uses it', async () => {
    const [first, second] = await Promise.all([
      runtimeConfig(),
      runtimeConfig(),
    ]);
    expect(first.status).toBe('ok');
    expect(first.config.GITHUB_TOKEN).toBe('gh-legacy');
    expect(second.config.GITHUB_TOKEN).toBe('gh-legacy');
    expect((await storedValue())?.startsWith('v2.')).toBe(true);
  });

  it('leaves the row alone and unreadable without a key', async () => {
    vi.stubEnv('ENCRYPTION_KEY', '');
    const before = await storedValue();
    expect((await runtimeConfig()).status).toBe('unreadable');
    expect(await storedValue()).toBe(before);
  });
});
