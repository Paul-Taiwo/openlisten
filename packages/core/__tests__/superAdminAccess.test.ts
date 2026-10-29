import { randomBytes, randomUUID } from 'node:crypto';

import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { accountDigest } from '../src/accounts/accountDigest.ts';
import { authorizeWorkspace } from '../src/accounts/authorizeWorkspace.ts';
import { createAccountAdmin } from '../src/accounts/createAccountAdmin.ts';
import { createMembers } from '../src/accounts/createMembers.ts';
import { createPasswordHasher } from '../src/accounts/createPasswordHasher.ts';
import { lockSuperAdmins } from '../src/accounts/lockSuperAdmins.ts';
import { ACCOUNT_SESSION_MS, DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  memberships,
  securityEvents,
  sessions,
  users,
} from '../src/db/schema.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';

const { mockEnabled } = vi.hoisted(() => ({
  mockEnabled: vi.fn(() => false),
}));
vi.mock('../src/accounts/tenancyEnabled.ts', () => ({
  tenancyEnabled: mockEnabled,
}));

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
const redis = createRedis(loadConfig().REDIS_URL);
const namespace = `test:super-admins:${randomUUID()}`;
const now = () => new Date();
const password = 'invented-super-admin-password';
let hash: string;
let admin: ReturnType<typeof createAccountAdmin>;
let members: ReturnType<typeof createMembers>;

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  hash = await createPasswordHasher().hash(password);
  admin = createAccountAdmin({ db, redis, namespace, now });
  members = createMembers({ db, redis, namespace, now });
});

beforeEach(async () => {
  mockEnabled.mockReturnValue(false);
  await db.delete(securityEvents);
  await db.delete(users);
});

afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

async function person(superAdmin: boolean, role: 'owner' | 'admin' | null) {
  const [user] = await db
    .insert(users)
    .values({
      email: `person-${randomUUID()}@example.test`,
      passwordHash: hash,
      superAdmin,
      passwordChangedAt: new Date(),
    })
    .returning();
  if (user === undefined) throw new Error('User missing');
  if (role !== null)
    await db
      .insert(memberships)
      .values({ workspaceId: DEFAULT_WORKSPACE_ID, userId: user.id, role });
  const token = randomBytes(32).toString('base64url');
  await db.insert(sessions).values({
    userId: user.id,
    tokenDigest: accountDigest(token),
    expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
  });
  return { ...user, token };
}

const as = (actorId: string | null) => () => Promise.resolve(actorId);

const set = (targetId: string, superAdmin: boolean, actorId: string | null) =>
  admin.setSuperAdmin({ targetId, superAdmin, authorize: as(actorId) });

async function audits() {
  return (await db.select().from(securityEvents)).map((row) => [
    row.operation,
    row.actorUserId,
    row.targetId,
  ]);
}

async function eligibleOwners() {
  return db
    .select({ id: users.id })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.workspaceId, DEFAULT_WORKSPACE_ID),
        eq(memberships.role, 'owner'),
        eq(users.superAdmin, true),
        isNull(users.disabledAt),
      ),
    );
}

async function untilWaiting(count: number) {
  for (let poll = 0; poll < 150; poll += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`,
    );
    if (row !== undefined && row.waiting >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('contenders never waited on the held lock');
}

async function whileSuperAdminsLocked(
  start: () => Promise<unknown>[],
  waiting: number,
) {
  let release = (): void => {
    throw new Error('not held');
  };
  let locked = release;
  const released = new Promise<void>((resolve) => {
    release = () => {
      resolve();
    };
  });
  const ready = new Promise<void>((resolve) => {
    locked = () => {
      resolve();
    };
  });
  const holder = db.transaction(async (tx) => {
    await lockSuperAdmins(tx);
    locked();
    await released;
  });
  let started: Promise<unknown>[] = [];
  let settled: PromiseSettledResult<unknown>[] = [];
  try {
    await ready;
    started = start();
    await untilWaiting(waiting);
  } finally {
    release();
    settled = await Promise.allSettled([holder, ...started]);
  }
  const failed = settled.find((result) => result.status === 'rejected');
  if (failed !== undefined) throw failed.reason;
  return settled.slice(1);
}

describe('super admin access', () => {
  it('grants and removes access with the acting admin audited', async () => {
    const actor = await person(true, 'owner');
    const target = await person(false, null);
    expect(await set(target.id, true, actor.id)).toBe('ok');
    expect(await set(target.id, false, actor.id)).toBe('ok');
    expect(await audits()).toEqual([
      ['account.super-admin-granted', actor.id, target.id],
      ['account.super-admin-revoked', actor.id, target.id],
    ]);
  });

  it('checks the admin before reporting nothing to change, and writes nothing either way', async () => {
    const actor = await person(true, 'owner');
    const target = await person(true, null);
    expect(await set(target.id, true, null)).toBe('password');
    expect(await set(target.id, true, actor.id)).toBe('unchanged');
    expect(await set(randomUUID(), true, actor.id)).toBe('missing');
    expect(await audits()).toEqual([]);
  });

  it('never removes the last enabled super admin, counting no disabled ones', async () => {
    const actor = await person(true, 'owner');
    const disabled = await person(true, null);
    await db
      .update(users)
      .set({ disabledAt: new Date() })
      .where(eq(users.id, disabled.id));
    expect(await set(actor.id, false, actor.id)).toBe('last');
    expect(await audits()).toEqual([]);
  });

  it('keeps a workspace with a super admin owner before M9, and drops that rule after', async () => {
    const owner = await person(true, 'owner');
    const other = await person(true, 'admin');
    expect(await set(owner.id, false, other.id)).toBe('sole-owner');
    mockEnabled.mockReturnValue(true);
    expect(await set(owner.id, false, other.id)).toBe('ok');
  });

  it('leaves one super admin when two remove each other at once', async () => {
    const first = await person(true, 'owner');
    const second = await person(true, 'owner');
    const results = await whileSuperAdminsLocked(
      () => [set(first.id, false, second.id), set(second.id, false, first.id)],
      2,
    );
    expect(
      results.map((result) =>
        result.status === 'fulfilled' ? result.value : null,
      ),
    ).toEqual(expect.arrayContaining(['ok', 'last']));
    expect(await eligibleOwners()).toHaveLength(1);
  });

  it('keeps an eligible owner when an owner leaves while the other is being demoted', async () => {
    const first = await person(true, 'owner');
    const second = await person(true, 'owner');
    await whileSuperAdminsLocked(
      () => [
        set(first.id, false, second.id),
        members.change(second.token, {
          kind: 'leave',
          workspaceId: DEFAULT_WORKSPACE_ID,
          password,
          address: null,
        }),
      ],
      2,
    );
    expect(await eligibleOwners()).toHaveLength(1);
  });

  it('after M9, removing super admin keeps workspace rights', async () => {
    mockEnabled.mockReturnValue(true);
    const owner = await person(true, 'owner');
    const actor = await person(true, null);
    expect(await set(owner.id, false, actor.id)).toBe('ok');
    const [session] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, owner.id));
    expect(
      await authorizeWorkspace(
        db,
        {
          kind: 'session',
          sessionId: session?.id ?? '',
          userId: owner.id,
          superAdmin: false,
        },
        DEFAULT_WORKSPACE_ID,
        'manage-members',
        new Date(),
      ),
    ).toMatchObject({ role: 'owner' });
  });

  it('refuses a membership change whose actor lost super admin while it waited', async () => {
    const first = await person(true, 'owner');
    const second = await person(true, 'owner');
    const member = await person(false, 'admin');
    await db
      .update(memberships)
      .set({ role: 'member' })
      .where(eq(memberships.userId, member.id));
    let held = (): void => {
      throw new Error('not held');
    };
    let release = held;
    const holding = new Promise<void>((resolve) => {
      held = () => {
        resolve();
      };
    });
    const released = new Promise<void>((resolve) => {
      release = () => {
        resolve();
      };
    });
    const demotion = admin.setSuperAdmin({
      targetId: first.id,
      superAdmin: false,
      authorize: async () => {
        held();
        await released;
        return second.id;
      },
    });
    let change: Promise<unknown> | null = null;
    let settled: PromiseSettledResult<unknown>[] = [];
    try {
      await holding;
      change = members.change(first.token, {
        kind: 'role',
        userId: member.id,
        role: 'admin',
        workspaceId: DEFAULT_WORKSPACE_ID,
        password,
        address: null,
      });
      await untilWaiting(1);
    } finally {
      release();
      settled = await Promise.allSettled([
        demotion,
        ...(change === null ? [] : [change]),
      ]);
    }
    expect(
      settled.map((result) =>
        result.status === 'fulfilled' ? result.value : 'rejected',
      ),
    ).toEqual(['ok', { status: 'forbidden' }]);
    const [role] = await db
      .select({ role: memberships.role })
      .from(memberships)
      .where(eq(memberships.userId, member.id));
    expect(role?.role).toBe('member');
    expect(
      (await audits()).filter(([operation]) =>
        String(operation).startsWith('membership.'),
      ),
    ).toEqual([]);
    const [session] = await db
      .select({ revokedAt: sessions.revokedAt })
      .from(sessions)
      .where(eq(sessions.userId, first.id));
    expect(session?.revokedAt).toBeNull();
  });

  it('rolls back the flag when its audit cannot be written', async () => {
    await person(true, 'owner');
    const target = await person(false, null);
    await expect(set(target.id, true, randomUUID())).rejects.toThrow();
    const [after] = await db
      .select({ superAdmin: users.superAdmin })
      .from(users)
      .where(eq(users.id, target.id));
    expect(after?.superAdmin).toBe(false);
    expect(await audits()).toEqual([]);
  });
});
