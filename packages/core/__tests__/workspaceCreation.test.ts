import { randomBytes, randomUUID } from 'node:crypto';

import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { accountDigest } from '../src/accounts/accountDigest.ts';
import { authorizeWorkspace } from '../src/accounts/authorizeWorkspace.ts';
import { createAccountAdmin } from '../src/accounts/createAccountAdmin.ts';
import { createAccounts } from '../src/accounts/createAccounts.ts';
import { createMembers } from '../src/accounts/createMembers.ts';
import { issueOwnerInvitation } from '../src/accounts/issueOwnerInvitation.ts';
import { runVerifyMail } from '../src/accounts/runVerifyMail.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import {
  ACCOUNT_SESSION_MS,
  DEFAULT_WORKSPACE_ID,
  INVITATION_TTL_MS,
  MEMBERS_LOCK_PREFIX,
  SUPER_ADMIN_LOCK,
} from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  invitations,
  memberships,
  securityEvents,
  sessions,
  users,
  workspaces,
} from '../src/db/schema.ts';
import { createLogger } from '../src/logger/createLogger.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { readAdminSettings } from '../src/settings/readAdminSettings.ts';
import { writeAdminSettings } from '../src/settings/writeAdminSettings.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import { testPasswordHasher } from '../src/testing/testPasswordHasher.ts';
import type { Db, DbTransaction, TestDatabase } from '../src/types.ts';

const PASSWORD = 'invented-first-owner-password';
const namespace = `test:workspace-create:${randomUUID()}`;
const redis = createRedis(loadConfig().REDIS_URL);
const LOCK_POLLS = 200;
const LOCK_POLL_MS = 20;
let db: Db;
let members: ReturnType<typeof createMembers>;
let accounts: ReturnType<typeof createAccounts>;
let superAdmin: string;
let dispose = () => Promise.resolve();

beforeAll(async () => {
  const testDb: TestDatabase = await createTestDatabase();
  dispose = testDb.drop;
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  dispose = async () => {
    try {
      await db.$client.end();
    } finally {
      await testDb.drop();
    }
  };
  await initializeSettings(db);
  const state = await readAdminSettings(db);
  const written = await writeAdminSettings(
    db,
    testEnv(),
    {
      revision: state.revision,
      set: {},
      clear: [],
      limits: {},
      clearLimits: [],
      plans: null,
      signup: null,
      email: {
        settings: { host: 'smtp.invented.test', port: 587, from: 'a@x.test' },
        password: null,
      },
    },
    new Date(),
    () => Promise.resolve(true),
  );
  if (written.status !== 'ok') throw new Error(written.status);
  members = createMembers({
    passwords: testPasswordHasher(),
    db,
    redis,
    namespace,
    now: () => new Date(),
  });
  accounts = createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    namespace,
    now: () => new Date(),
  });
});

beforeEach(async () => {
  await db.delete(invitations);
  await db.delete(securityEvents);
  await db.delete(users);
  superAdmin = await person('root@example.test', true);
});

afterAll(async () => {
  try {
    const keys = await redis.keys(`${namespace}:*`);
    if (keys.length > 0) await redis.del(...keys);
    await redis.quit();
  } finally {
    await dispose();
  }
});

function liveSuperAdmin(id: string) {
  return async (tx: DbTransaction) => {
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, id),
          eq(users.superAdmin, true),
          isNull(users.disabledAt),
        ),
      );
    return user?.id ?? null;
  };
}

async function untilWaiting(waiters: number) {
  for (let poll = 0; poll < LOCK_POLLS; poll += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`,
    );
    if (row !== undefined && row.waiting >= waiters) return;
    await new Promise((done) => setTimeout(done, LOCK_POLL_MS));
  }
  throw new Error('The operation never waited on the held lock');
}

async function whileLocked<T>(
  key: string,
  start: () => Promise<T>,
  meanwhile: () => Promise<unknown>,
  waiters = 1,
) {
  let release: () => void = () => undefined;
  const released = new Promise<void>((done) => {
    release = done;
  });
  let held: () => void = () => undefined;
  let failed: (error: unknown) => void = () => undefined;
  const holding = new Promise<void>((done, fail) => {
    held = done;
    failed = fail;
  });
  const holder = db
    .transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`,
      );
      held();
      await released;
    })
    .catch((error: unknown) => {
      failed(error);
      throw error;
    });
  let running: Promise<T> | null = null;
  try {
    await holding;
    running = start();
    await untilWaiting(waiters);
    await meanwhile();
  } finally {
    release();
    await Promise.allSettled([holder, running]);
  }
  await holder;
  return running;
}

async function person(email: string, isSuperAdmin: boolean) {
  const [user] = await db
    .insert(users)
    .values({
      email,
      passwordHash: 'unused',
      passwordChangedAt: new Date(),
      superAdmin: isSuperAdmin,
    })
    .returning({ id: users.id });
  if (user === undefined) throw new Error('No user');
  return user.id;
}

function create(
  input: unknown,
  actor: string | null = superAdmin,
  connection: Db = db,
  authorize: (tx: DbTransaction) => Promise<string | null> = () =>
    Promise.resolve(actor),
) {
  return createAccountAdmin({
    db: connection,
    redis,
    namespace,
    now: () => new Date(),
  }).createWorkspace({ input, authorize });
}

async function created(ownerEmail: string) {
  return db.transaction(async (tx) => {
    const [workspace] = await tx
      .insert(workspaces)
      .values({ name: 'Kudi' })
      .returning({ id: workspaces.id });
    if (workspace === undefined) throw new Error('No workspace');
    const invitation = await issueOwnerInvitation(tx, {
      workspaceId: workspace.id,
      email: ownerEmail.toLowerCase(),
      issuer: superAdmin,
      now: new Date(),
    });
    return { workspaceId: workspace.id, token: invitation.token };
  });
}

async function joined() {
  const outcome = await create({ name: 'Kudi' });
  if (outcome.status !== 'joined') throw new Error(outcome.status);
  return outcome.workspaceId;
}

async function secondOwnerLink(workspaceId: string, email: string) {
  const token = randomBytes(32).toString('base64url');
  await db.insert(invitations).values({
    workspaceId,
    email,
    role: 'owner',
    tokenDigest: accountDigest(token),
    invitedBy: superAdmin,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
  });
  return token;
}

const accept = (token: string) => members.accept({ token, session: null });

async function confirm() {
  const links: string[] = [];
  await runVerifyMail({
    db,
    key: undefined,
    appUrl: 'https://openlisten.example',
    now: () => new Date(),
    logger: createLogger({ name: 'test', level: 'silent' }),
    send: (smtp, mail) => {
      links.push(mail.link);
      return Promise.resolve();
    },
    rejected: () => false,
  });
  return Promise.all(
    links.map((link) =>
      accounts.verifyEmail({
        token: new URLSearchParams(new URL(link).hash.slice(1)).get('token'),
        password: PASSWORD,
      }),
    ),
  );
}

async function join(token: string) {
  expect(await accept(token)).toEqual({ status: 'confirm' });
  expect(await confirm()).toEqual(['ok']);
}

async function owners(workspaceId: string) {
  return db
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.role, 'owner'),
      ),
    );
}

async function sessionFor(userId: string) {
  const [session] = await db
    .insert(sessions)
    .values({
      userId,
      tokenDigest: accountDigest(randomBytes(32).toString('base64url')),
      expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
    })
    .returning({ id: sessions.id });
  if (session === undefined) throw new Error('No session');
  return { kind: 'session' as const, userId, sessionId: session.id };
}

describe('creating a workspace', () => {
  it('makes the creator its only owner, with no owner link', async () => {
    const peerBefore = await db
      .select()
      .from(memberships)
      .where(eq(memberships.workspaceId, DEFAULT_WORKSPACE_ID));
    const workspaceId = await joined();
    expect(await owners(workspaceId)).toEqual([{ userId: superAdmin }]);
    expect(
      await authorizeWorkspace(
        db,
        { ...(await sessionFor(superAdmin)), superAdmin: true },
        workspaceId,
        'manage-settings',
        new Date(),
      ),
    ).not.toBeNull();
    expect(await db.select().from(invitations)).toEqual([]);
    expect(
      await db
        .select()
        .from(memberships)
        .where(eq(memberships.workspaceId, DEFAULT_WORKSPACE_ID)),
    ).toEqual(peerBefore);
    expect(
      (
        await db
          .select({ operation: securityEvents.operation })
          .from(securityEvents)
          .where(eq(securityEvents.workspaceId, workspaceId))
      )
        .map(({ operation }) => operation)
        .sort(),
    ).toEqual(['membership.created', 'workspace.created']);
  });

  it('drops the creation when the creator stops being a super admin while it waits', async () => {
    const before = (await db.select().from(workspaces)).length;
    const result = await whileLocked(
      SUPER_ADMIN_LOCK,
      () =>
        create({ name: 'Kudi' }, superAdmin, db, liveSuperAdmin(superAdmin)),
      () =>
        db
          .update(users)
          .set({ superAdmin: false })
          .where(eq(users.id, superAdmin)),
    );
    expect(result).toEqual({ status: 'password' });
    expect((await db.select().from(workspaces)).length).toBe(before);
    expect(await db.select().from(securityEvents)).toEqual([]);
  });

  it('refuses without live authority, or on bad input, writing nothing', async () => {
    const before = (await db.select().from(workspaces)).length;
    const membershipsBefore = (await db.select().from(memberships)).length;
    expect(await create({ name: 'Kudi' }, null)).toEqual({
      status: 'password',
    });
    for (const input of [
      { name: '' },
      { name: 'x'.repeat(81) },
      { name: 'Kudi', ownerEmail: 'o@example.test' },
      { name: 'Kudi', role: 'admin' },
    ])
      expect(await create(input)).toEqual({ status: 'invalid' });
    expect((await db.select().from(workspaces)).length).toBe(before);
    expect((await db.select().from(memberships)).length).toBe(
      membershipsBefore,
    );
    expect(await db.select().from(invitations)).toEqual([]);
    expect(await db.select().from(securityEvents)).toEqual([]);
  });

  it('rolls everything back when the audit write fails', async () => {
    const before = (await db.select().from(workspaces)).length;
    const membershipsBefore = (await db.select().from(memberships)).length;
    const failing: Db = Object.assign(Object.create(db) as Db, {
      transaction: (...[work, config]: Parameters<Db['transaction']>) =>
        db.transaction((tx) => {
          let inserts = 0;
          const broken: DbTransaction = Object.assign(
            Object.create(tx) as DbTransaction,
            {
              insert: (...args: Parameters<DbTransaction['insert']>) => {
                inserts += 1;
                if (inserts === 3) throw new Error('invented audit failure');
                return tx.insert(...args);
              },
            },
          );
          return work(broken);
        }, config),
    });
    await expect(create({ name: 'Kudi' }, superAdmin, failing)).rejects.toThrow(
      'invented audit failure',
    );
    expect((await db.select().from(workspaces)).length).toBe(before);
    expect((await db.select().from(memberships)).length).toBe(
      membershipsBefore,
    );
  });
});

describe('first-owner links for older workspaces', () => {
  it('lets the invited first owner join and act, leaving the issuer outside', async () => {
    const peerBefore = await db
      .select()
      .from(memberships)
      .where(eq(memberships.workspaceId, DEFAULT_WORKSPACE_ID));
    const outcome = await created('Owner@Example.test');
    expect(await members.inspect(outcome.token, null, null)).toMatchObject({
      status: 'ready',
      workspaceName: 'Kudi',
      email: 'owner@example.test',
      role: 'owner',
    });
    await join(outcome.token);
    const [owner] = await db
      .select()
      .from(users)
      .where(eq(users.email, 'owner@example.test'));
    if (owner === undefined) throw new Error('No owner');
    expect(owner.superAdmin).toBe(false);
    expect(await owners(outcome.workspaceId)).toEqual([{ userId: owner.id }]);
    expect(
      await authorizeWorkspace(
        db,
        { ...(await sessionFor(owner.id)), superAdmin: false },
        outcome.workspaceId,
        'manage-settings',
        new Date(),
      ),
    ).not.toBeNull();
    expect(
      await authorizeWorkspace(
        db,
        { ...(await sessionFor(superAdmin)), superAdmin: true },
        outcome.workspaceId,
        'read',
        new Date(),
      ),
    ).toBeNull();
    expect(
      await db
        .select()
        .from(memberships)
        .where(eq(memberships.workspaceId, DEFAULT_WORKSPACE_ID)),
    ).toEqual(peerBefore);
    expect(
      (
        await db
          .select({ operation: securityEvents.operation })
          .from(securityEvents)
          .where(eq(securityEvents.workspaceId, outcome.workspaceId))
      )
        .map(({ operation }) => operation)
        .sort(),
    ).toEqual(['invitation.accepted']);
  });

  it('lets exactly one of two racing first-owner links win once confirmed', async () => {
    const outcome = await created('a@example.test');
    const other = await secondOwnerLink(outcome.workspaceId, 'b@example.test');
    const usersBefore = (await db.select().from(users)).length;
    expect(await Promise.all([accept(outcome.token), accept(other)])).toEqual([
      { status: 'confirm' },
      { status: 'confirm' },
    ]);
    expect(await owners(outcome.workspaceId)).toEqual([]);
    expect(await confirm()).toEqual(['ok', 'ok']);
    expect(await owners(outcome.workspaceId)).toHaveLength(1);
    expect((await db.select().from(users)).length).toBe(usersBefore + 2);
    expect(
      await db
        .select()
        .from(securityEvents)
        .where(eq(securityEvents.operation, 'invitation.accepted')),
    ).toHaveLength(1);
  });

  it('keeps a leftover first-owner link dead after the first owner is disabled or removed', async () => {
    const outcome = await created('a@example.test');
    const leftover = await secondOwnerLink(
      outcome.workspaceId,
      'b@example.test',
    );
    await join(outcome.token);
    const [first] = await owners(outcome.workspaceId);
    if (first === undefined) throw new Error('No first owner');
    await db
      .update(users)
      .set({ disabledAt: new Date() })
      .where(eq(users.id, first.userId));
    expect(await members.inspect(leftover, null, null)).toEqual({
      status: 'invalid',
    });
    await db
      .delete(memberships)
      .where(eq(memberships.workspaceId, outcome.workspaceId));
    expect(await accept(leftover)).toEqual({ status: 'invalid' });
    expect(await owners(outcome.workspaceId)).toEqual([]);
  });

  it('refuses a first-owner link once its issuer is an owner there, demoted or disabled', async () => {
    const owned = await created('a@example.test');
    await db.insert(memberships).values({
      workspaceId: owned.workspaceId,
      userId: superAdmin,
      role: 'owner',
    });
    expect(await accept(owned.token)).toEqual({ status: 'invalid' });

    const demoted = await created('b@example.test');
    await db
      .update(users)
      .set({ superAdmin: false })
      .where(eq(users.id, superAdmin));
    expect(await accept(demoted.token)).toEqual({ status: 'invalid' });

    await db
      .update(users)
      .set({ superAdmin: true, disabledAt: new Date() })
      .where(eq(users.id, superAdmin));
    const disabled = await secondOwnerLink(
      demoted.workspaceId,
      'c@example.test',
    );
    expect(await accept(disabled)).toEqual({ status: 'invalid' });
    expect(await owners(demoted.workspaceId)).toEqual([]);
  });

  it.each([
    { change: 'demoted', set: { superAdmin: false } },
    { change: 'disabled', set: { disabledAt: new Date() } },
  ])(
    'refuses acceptance when the issuer is $change while it waits for the workspace lock',
    async ({ set }) => {
      const outcome = await created('a@example.test');
      const usersBefore = (await db.select().from(users)).length;
      const result = await whileLocked(
        MEMBERS_LOCK_PREFIX + outcome.workspaceId,
        () => accept(outcome.token),
        () => db.update(users).set(set).where(eq(users.id, superAdmin)),
      );
      expect(result).toEqual({ status: 'invalid' });
      expect((await db.select().from(users)).length).toBe(usersBefore);
      expect(await owners(outcome.workspaceId)).toEqual([]);
      expect(
        await db
          .select()
          .from(securityEvents)
          .where(eq(securityEvents.operation, 'invitation.accepted')),
      ).toEqual([]);
    },
  );

  it('grants one owner when two first-owner confirmations queue behind the workspace lock', async () => {
    const outcome = await created('a@example.test');
    const other = await secondOwnerLink(outcome.workspaceId, 'b@example.test');
    expect(await Promise.all([accept(outcome.token), accept(other)])).toEqual([
      { status: 'confirm' },
      { status: 'confirm' },
    ]);
    const results = await whileLocked(
      MEMBERS_LOCK_PREFIX + outcome.workspaceId,
      confirm,
      () => Promise.resolve(),
      2,
    );
    expect(results).toEqual(['ok', 'ok']);
    expect(await owners(outcome.workspaceId)).toHaveLength(1);
  });
});

describe('reissuing a first-owner link', () => {
  function reissue(
    input: unknown,
    authorize: (tx: DbTransaction) => Promise<string | null> = () =>
      Promise.resolve(superAdmin),
  ) {
    return createAccountAdmin({
      db,
      redis,
      namespace,
      now: () => new Date(),
    }).reissueOwnerLink({ input, authorize });
  }

  it('replaces an expired link and revokes the old one', async () => {
    const outcome = await created('a@example.test');
    await db
      .update(invitations)
      .set({ expiresAt: new Date(Date.now() - 1) })
      .where(eq(invitations.workspaceId, outcome.workspaceId));
    const fresh = await reissue({
      workspaceId: outcome.workspaceId,
      ownerEmail: 'b@example.test',
    });
    if (fresh.status !== 'issued') throw new Error(fresh.status);
    expect(await accept(outcome.token)).toEqual({ status: 'invalid' });
    await join(fresh.token);
    expect(await owners(outcome.workspaceId)).toHaveLength(1);
  });

  it.each([
    {
      name: 'the default workspace without its owner',
      id: () => Promise.resolve(DEFAULT_WORKSPACE_ID),
    },
    {
      name: 'an ownerless workspace that never had a first-owner link',
      id: async () => {
        const [workspace] = await db
          .insert(workspaces)
          .values({ name: 'Ownerless' })
          .returning({ id: workspaces.id });
        if (workspace === undefined) throw new Error('No workspace');
        return workspace.id;
      },
    },
  ])('refuses $name as ineligible', async ({ id }) => {
    const workspaceId = await id();
    expect(
      await reissue({ workspaceId, ownerEmail: 'b@example.test' }),
    ).toEqual({ status: 'ineligible' });
    expect(await db.select().from(invitations)).toEqual([]);
  });

  it('refuses an onboarding workspace that has any owner, even a disabled one', async () => {
    const outcome = await created('a@example.test');
    const disabledOwner = await person('disabled-owner@example.test', false);
    await db
      .update(users)
      .set({ disabledAt: new Date() })
      .where(eq(users.id, disabledOwner));
    await db.insert(memberships).values({
      workspaceId: outcome.workspaceId,
      userId: disabledOwner,
      role: 'owner',
    });
    const before = await db.select().from(invitations);
    expect(
      await reissue({
        workspaceId: outcome.workspaceId,
        ownerEmail: 'b@example.test',
      }),
    ).toEqual({ status: 'initialized' });
    expect(await db.select().from(invitations)).toEqual(before);
  });

  it('lets a different super admin replace a revoked onboarding link', async () => {
    const outcome = await created('a@example.test');
    await db
      .update(invitations)
      .set({ revokedAt: new Date() })
      .where(eq(invitations.workspaceId, outcome.workspaceId));
    await db
      .update(users)
      .set({ superAdmin: false })
      .where(eq(users.id, superAdmin));
    const other = await person('other-root@example.test', true);
    const fresh = await reissue(
      { workspaceId: outcome.workspaceId, ownerEmail: 'b@example.test' },
      () => Promise.resolve(other),
    );
    if (fresh.status !== 'issued') throw new Error(fresh.status);
    await join(fresh.token);
    expect(await owners(outcome.workspaceId)).toHaveLength(1);
  });

  it('refuses for good once an owner link was accepted, even after that owner is removed', async () => {
    const outcome = await created('a@example.test');
    await join(outcome.token);
    await db
      .delete(memberships)
      .where(eq(memberships.workspaceId, outcome.workspaceId));
    const before = await db.select().from(invitations);
    expect(
      await reissue({
        workspaceId: outcome.workspaceId,
        ownerEmail: 'b@example.test',
      }),
    ).toEqual({ status: 'initialized' });
    expect(await db.select().from(invitations)).toEqual(before);
  });

  it('refuses a suspended workspace and lost authority after the lock wait', async () => {
    const outcome = await created('a@example.test');
    const input = {
      workspaceId: outcome.workspaceId,
      ownerEmail: 'b@example.test',
    };
    const before = await db.select().from(invitations);
    expect(
      await whileLocked(
        SUPER_ADMIN_LOCK,
        () => reissue(input, liveSuperAdmin(superAdmin)),
        () =>
          db
            .update(users)
            .set({ superAdmin: false })
            .where(eq(users.id, superAdmin)),
      ),
    ).toEqual({ status: 'password' });
    await db
      .update(users)
      .set({ superAdmin: true })
      .where(eq(users.id, superAdmin));
    await db
      .update(workspaces)
      .set({ status: 'suspended' })
      .where(eq(workspaces.id, outcome.workspaceId));
    expect(await reissue(input)).toEqual({ status: 'missing' });
    expect(await db.select().from(invitations)).toEqual(before);
  });

  it('lets an old link and a reissue queued behind the workspace lock produce at most one owner', async () => {
    const outcome = await created('a@example.test');
    const [accepted, reissued] = await whileLocked(
      MEMBERS_LOCK_PREFIX + outcome.workspaceId,
      () =>
        Promise.all([
          accept(outcome.token),
          reissue({
            workspaceId: outcome.workspaceId,
            ownerEmail: 'b@example.test',
          }),
        ]),
      () => Promise.resolve(),
      2,
    );
    expect(['confirm', 'invalid']).toContain(accepted.status);
    if (reissued.status !== 'issued') throw new Error(reissued.status);
    expect(await accept(outcome.token)).toEqual({ status: 'invalid' });
    await confirm();
    expect(await owners(outcome.workspaceId)).toEqual([]);
    await join(reissued.token);
    expect(await owners(outcome.workspaceId)).toHaveLength(1);
  });
});
