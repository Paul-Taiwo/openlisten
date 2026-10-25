import { randomBytes } from 'node:crypto';

import { createDb, runMigrations, schema } from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { sql } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { saveOAuthApplicationAction } from '../lib/oauth/actions/saveOAuthApplicationAction.ts';

const {
  mockActionOrigin,
  mockCurrentActor,
  mockStepUpProof,
  mockStepUpHolds,
  mockServerDb,
  mockLog,
} = vi.hoisted(() => ({
  mockActionOrigin: vi.fn(),
  mockCurrentActor: vi.fn(),
  mockStepUpProof: vi.fn(),
  mockStepUpHolds: vi.fn(),
  mockServerDb: vi.fn(),
  mockLog: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionOrigin.ts', () => ({
  actionOrigin: mockActionOrigin,
}));
vi.mock('../lib/auth/currentActor.ts', () => ({
  currentActor: mockCurrentActor,
}));
vi.mock('../lib/auth/stepUpProof.ts', () => ({ stepUpProof: mockStepUpProof }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: () => ({ stepUpHolds: mockStepUpHolds }),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ error: mockLog }),
}));

const { oauthApplications, securityEvents, users } = schema;
const SECRET = 'invented-oauth-client-secret-sentinel';
const SENTINEL = 'invented-sensitive-query-sentinel';

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let userId: string;

const change = {
  provider: 'slack',
  applicationId: null,
  revision: null,
  clientId: 'invented-client-id',
  clientSecret: SECRET,
  enabled: true,
};

beforeAll(async () => {
  vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
  const [user] = await db
    .insert(users)
    .values({
      email: 'super-admin@example.test',
      passwordHash: 'unused',
      superAdmin: true,
      passwordChangedAt: new Date(),
    })
    .returning({ id: users.id });
  if (user === undefined) throw new Error('user insert returned no row');
  userId = user.id;
});

beforeEach(async () => {
  vi.clearAllMocks();
  mockActionOrigin.mockResolvedValue(true);
  mockCurrentActor.mockResolvedValue({ userId, superAdmin: true });
  mockStepUpProof.mockResolvedValue({ token: 'session', proof: {} });
  mockStepUpHolds.mockResolvedValue({ superAdmin: true });
  await db.delete(securityEvents);
  await db.delete(oauthApplications);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.$client.end();
  await testDb.drop();
});

describe('saveOAuthApplicationAction', () => {
  it('saves for a live super admin', async () => {
    expect(await saveOAuthApplicationAction(change, 'password', false)).toBe(
      'ok',
    );
    expect(await db.select().from(oauthApplications)).toHaveLength(1);
  });

  it('refuses someone who is not a super admin, writing nothing', async () => {
    mockCurrentActor.mockResolvedValue({ userId, superAdmin: false });
    expect(await saveOAuthApplicationAction(change, 'password', false)).toBe(
      'forbidden',
    );
    expect(mockStepUpProof).not.toHaveBeenCalled();
    expect(await db.select().from(oauthApplications)).toEqual([]);
  });

  it('writes nothing when super admin status is lost before the write', async () => {
    mockStepUpHolds.mockResolvedValue({ superAdmin: false });
    expect(await saveOAuthApplicationAction(change, 'password', false)).toBe(
      'password',
    );
    expect(await db.select().from(oauthApplications)).toEqual([]);
  });

  it('rolls back a failed save and logs no query, secret or ciphertext', async () => {
    await db.execute(
      sql.raw(
        `create function reject_oauth_event() returns trigger language plpgsql as $$ begin raise exception '${SENTINEL}'; end $$`,
      ),
    );
    await db.execute(
      sql`create trigger reject_oauth_event before insert on security_events for each row execute function reject_oauth_event()`,
    );
    try {
      expect(await saveOAuthApplicationAction(change, 'password', false)).toBe(
        'failed',
      );
      expect(await db.select().from(oauthApplications)).toEqual([]);
      expect(mockLog).toHaveBeenCalledWith(
        expect.objectContaining({ operation: 'oauth-application.save' }),
        'OAuth application save unavailable',
      );
      expect(JSON.stringify(mockLog.mock.calls)).not.toMatch(
        new RegExp(
          `${SENTINEL}|${SECRET}|invented-client-id|v2\\.|insert into`,
          'i',
        ),
      );
    } finally {
      await db.execute(sql`drop trigger reject_oauth_event on security_events`);
      await db.execute(sql`drop function reject_oauth_event()`);
    }
  });
});
