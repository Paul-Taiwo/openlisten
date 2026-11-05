import { randomUUID } from 'node:crypto';

import {
  createAccounts,
  createDb,
  createLogger,
  createRedis,
  loadConfig,
  runMigrations,
  schema,
} from '@openlisten/core';
import {
  createTestDatabase,
  testPasswordHasher,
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

import { requestReset } from '../app/forgot/requestReset.ts';
import { ACCOUNT_INITIAL_STATE, FORGOT_COPY } from '../lib/constants.ts';

const { lines, requestHeaders, mockAccounts } = vi.hoisted(() => ({
  lines: [] as string[],
  requestHeaders: new Headers(),
  mockAccounts: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () =>
    createLogger({
      name: 'test',
      destination: { write: (line: string) => lines.push(line) },
    }),
}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(requestHeaders),
}));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => ({
    ...loadConfig(),
    APP_URL: 'https://openlisten.test',
    TRUSTED_PROXY: false,
  }),
}));

const IDENTITY_LIMIT = 10;
const redis = createRedis(loadConfig().REDIS_URL);
const namespace = `test:forgot:${randomUUID()}`;
let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let accounts: ReturnType<typeof createAccounts>;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  accounts = createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    namespace,
    now: () => new Date(),
  });
  await db.insert(schema.users).values({
    email: 'known@example.test',
    passwordHash: 'invented-hash',
    passwordChangedAt: new Date(),
  });
});
beforeEach(async () => {
  lines.length = 0;
  mockAccounts.mockReturnValue(accounts);
  requestHeaders.set('origin', 'https://openlisten.test');
  await db.delete(schema.accountMail);
});
afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

function ask(email: string) {
  const form = new FormData();
  form.set('email', email);
  return requestReset(ACCOUNT_INITIAL_STATE, form);
}

describe('forgot password request', () => {
  it('gives the same reply for known and unknown emails, and queues both without a lookup', async () => {
    expect(await ask('known@example.test')).toEqual({
      error: null,
      completed: true,
    });
    expect(await ask('nobody@example.test')).toEqual({
      error: null,
      completed: true,
    });
    const rows = await db.select().from(schema.accountMail);
    expect(rows.map((row) => [row.email, row.userId])).toEqual([
      ['known@example.test', null],
      ['nobody@example.test', null],
    ]);
  });

  it('gives the same reply when the address is rate limited, without queueing', async () => {
    const email = `limited-${randomUUID()}@example.test`;
    for (let i = 0; i <= IDENTITY_LIMIT; i += 1) {
      await db.delete(schema.accountMail);
      expect(await ask(email)).toEqual({ error: null, completed: true });
    }
    expect(await db.select().from(schema.accountMail)).toEqual([]);
  });

  it('refuses a cross-site post without queueing', async () => {
    requestHeaders.set('origin', 'https://elsewhere.test');
    expect(await ask('known@example.test')).toEqual({
      error: FORGOT_COPY.failed,
      completed: false,
    });
    expect(await db.select().from(schema.accountMail)).toEqual([]);
  });

  it('logs a failure without the address or the query', async () => {
    const failure = Object.assign(
      new Error(
        'insert into "account_mail" params: sentinel-user@example.test',
      ),
      {
        cause: { query: 'insert into account_mail', code: '23505' },
        sentinel: 'sentinel-user@example.test',
      },
    );
    mockAccounts.mockReturnValue({
      requestReset: () => Promise.reject(failure),
    });
    expect(await ask('sentinel-user@example.test')).toEqual({
      error: FORGOT_COPY.failed,
      completed: false,
    });
    expect(lines).toHaveLength(1);
    for (const secret of ['sentinel-user', 'insert into', 'account_mail'])
      expect(lines[0]).not.toContain(secret);
  });

  it('reports a failure when the account service cannot start', async () => {
    mockAccounts.mockImplementation(() => {
      throw new Error('sentinel-user@example.test pool failed');
    });
    expect(await ask('sentinel-user@example.test')).toEqual({
      error: FORGOT_COPY.failed,
      completed: false,
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('sentinel-user');
  });
});
