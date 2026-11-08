import { randomUUID } from 'node:crypto';

import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { accountDigest } from '../src/accounts/accountDigest.ts';
import { createAccountAdmin } from '../src/accounts/createAccountAdmin.ts';
import { createAccounts } from '../src/accounts/createAccounts.ts';
import { createMembers } from '../src/accounts/createMembers.ts';
import { issueOwnerInvitation } from '../src/accounts/issueOwnerInvitation.ts';
import { lockRecipient } from '../src/accounts/lockRecipient.ts';
import { lockSignups } from '../src/accounts/lockSignups.ts';
import { mintResetGrant } from '../src/accounts/mintResetGrant.ts';
import { runVerifyMail } from '../src/accounts/runVerifyMail.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import {
  ACCOUNT_TOKEN_LENGTH,
  AUTH_RATE_IDENTITY_MAX,
  RESET_MAIL_COOLDOWN_MS,
  VERIFY_LINK_MS,
  VERIFY_LIVE_LINKS_MAX,
} from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  accountMail,
  accountTokens,
  invitations,
  memberships,
  sessions,
  users,
  workspaces,
} from '../src/db/schema.ts';
import { createLogger } from '../src/logger/createLogger.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { readAdminSettings } from '../src/settings/readAdminSettings.ts';
import { writeAdminSettings } from '../src/settings/writeAdminSettings.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testPasswordHasher } from '../src/testing/testPasswordHasher.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import type {
  AdminChange,
  Db,
  DbTransaction,
  ResetMail,
} from '../src/types.ts';

const env = testEnv();
const redis = createRedis(loadConfig().REDIS_URL);
const namespace = `test:signup:${randomUUID()}`;
const PASSWORD = 'invented-signup-password';
const APP_URL = 'https://openlisten.example';
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;
let clock = new Date('2026-11-03T10:00:00Z');
const now = () => clock;
let accounts: ReturnType<typeof createAccounts>;
let hashed = 0;
const hasher = testPasswordHasher();
const countingHasher = {
  ...hasher,
  hash: (value: string) => {
    hashed += 1;
    return hasher.hash(value);
  },
};

async function admin(change: Partial<AdminChange>) {
  const state = await readAdminSettings(db);
  const outcome = await writeAdminSettings(
    db,
    env,
    {
      revision: state.revision,
      set: {},
      clear: [],
      limits: {},
      clearLimits: [],
      email: null,
      plans: null,
      signup: null,
      ...change,
    },
    now(),
    () => Promise.resolve(true),
  );
  if (outcome.status !== 'ok') throw new Error(outcome.status);
}

async function openSignup(maxWorkspaces = 50) {
  await admin({
    signup: { open: true, maxWorkspaces },
    email: {
      settings: { host: 'smtp.invented.test', port: 587, from: 'a@x.test' },
      password: null,
    },
  });
}

const REJECTION = new Error('550 Mailbox unavailable');

async function deliver(
  outcome: (mail: ResetMail) => Promise<void> = () => Promise.resolve(),
): Promise<string[]> {
  const links: string[] = [];
  await runVerifyMail({
    db,
    key: undefined,
    appUrl: APP_URL,
    now,
    logger: createLogger({ name: 'test', level: 'silent' }),
    send: async (smtp, mail: ResetMail) => {
      await outcome(mail);
      links.push(mail.link);
    },
    rejected: (error) => error === REJECTION,
  });
  return links;
}

const tokenOf = (link: string) =>
  new URLSearchParams(new URL(link).hash.slice(1)).get('token') ?? '';

const email = () => `person-${randomUUID()}@example.test`;

const freeWorkspaces = async () =>
  (await db.select().from(workspaces).where(eq(workspaces.plan, 'free')))
    .length;

const afterCooldown = () => {
  clock = new Date(clock.getTime() + RESET_MAIL_COOLDOWN_MS + 1000);
};

async function untilWaiting(count: number) {
  for (let poll = 0; poll < 250; poll += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if (row !== undefined && row.waiting >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('contenders never waited on the held lock');
}

async function hold(lock: (tx: DbTransaction) => Promise<unknown>) {
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked = (): void => undefined;
  const ready = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const holder = db.transaction(async (tx) => {
    await lock(tx);
    locked();
    await released;
  });
  await ready;
  return async () => {
    release();
    await holder;
  };
}

async function linkFor(address: string) {
  await accounts.signup({ email: address, accepted: true });
  const [link] = await deliver();
  if (link === undefined) throw new Error('No confirmation sent');
  return tokenOf(link);
}

async function superAdmin() {
  const [user] = await db
    .insert(users)
    .values({
      email: email(),
      passwordHash: 'unusable',
      passwordChangedAt: now(),
      superAdmin: true,
    })
    .returning({ id: users.id });
  if (user === undefined) throw new Error('No super admin');
  return user.id;
}

async function unlimitedWorkspace() {
  const [workspace] = await db
    .insert(workspaces)
    .values({ name: `Admin made ${randomUUID()}` })
    .returning({ id: workspaces.id });
  if (workspace === undefined) throw new Error('No workspace');
  return workspace.id;
}

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await initializeSettings(db);
  accounts = createAccounts({
    db,
    redis,
    now,
    namespace,
    passwords: countingHasher,
  });
});

beforeEach(async () => {
  clock = new Date(clock.getTime() + 60 * 60_000);
  await db.delete(accountMail);
  await db.delete(accountTokens);
  await db.delete(invitations);
  await db.delete(users);
  await db.delete(workspaces).where(eq(workspaces.plan, 'free'));
  await admin({ signup: {}, email: { settings: null, password: null } });
});

afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

describe('self-service sign-up', () => {
  it('stays closed by default and creates nothing', async () => {
    expect(await accounts.signup({ email: email(), accepted: true })).toBe(
      'closed',
    );
    expect(await db.select().from(users)).toEqual([]);
  });

  it('stays closed while System email is not set up', async () => {
    await admin({ signup: { open: true } });
    expect(await accounts.signup({ email: email(), accepted: true })).toBe(
      'closed',
    );
  });

  it('refuses without agreeing to the terms', async () => {
    await openSignup();
    expect(await accounts.signup({ email: email(), accepted: false })).toBe(
      'invalid',
    );
    expect(await db.select().from(users)).toEqual([]);
  });

  it('creates an account with no usable password until confirmed', async () => {
    await openSignup();
    const address = email();
    expect(await accounts.signup({ email: address, accepted: true })).toBe(
      'sent',
    );
    const [user] = await db.select().from(users);
    expect(user?.emailVerifiedAt).toBeNull();
    expect(
      await accounts.login({
        email: address,
        password: PASSWORD,
        address: null,
      }),
    ).toBeNull();
    expect(await db.select().from(sessions)).toEqual([]);
    expect(await db.select().from(memberships)).toEqual([]);
  });

  it('lets only the inbox owner choose the password, so an earlier sign-up cannot keep its own', async () => {
    await openSignup();
    const victim = email();
    await accounts.signup({ email: victim, accepted: true });
    await accounts.signup({ email: victim, accepted: true });
    const [link] = await deliver();
    if (link === undefined) throw new Error('No confirmation sent');
    expect(
      await accounts.verifyEmail({
        token: tokenOf(link),
        password: 'chosen-by-the-inbox-owner',
      }),
    ).toBe('ok');
    expect(
      await accounts.login({
        email: victim,
        password: PASSWORD,
        address: null,
      }),
    ).toBeNull();
    expect(
      await accounts.login({
        email: victim,
        password: 'chosen-by-the-inbox-owner',
        address: null,
      }),
    ).not.toBeNull();
  });

  it('answers the same for an address that already has an account', async () => {
    await openSignup();
    const address = email();
    await accounts.signup({ email: address, accepted: true });
    expect(
      await accounts.signup({ email: address.toUpperCase(), accepted: true }),
    ).toBe('sent');
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it('confirms the email, opens a Free workspace and lets the owner sign in', async () => {
    await openSignup();
    const address = email();
    await accounts.signup({ email: address, accepted: true });
    const [link] = await deliver();
    if (link === undefined) throw new Error('No confirmation sent');
    expect(link.startsWith(`${APP_URL}/verify#token=`)).toBe(true);
    expect(
      await accounts.verifyEmail({ token: tokenOf(link), password: PASSWORD }),
    ).toBe('ok');
    const [user] = await db.select().from(users);
    expect(user?.emailVerifiedAt).not.toBeNull();
    const owned = await db
      .select({ plan: workspaces.plan, role: memberships.role })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(eq(memberships.userId, user?.id ?? ''));
    expect(owned).toEqual([{ plan: 'free', role: 'owner' }]);
    expect(
      await accounts.verifyEmail({ token: tokenOf(link), password: PASSWORD }),
    ).toBe('invalid');
    expect(
      await accounts.login({
        email: address,
        password: PASSWORD,
        address: null,
      }),
    ).not.toBeNull();
  });

  it('keeps a confirmation link working when a password reset is issued', async () => {
    await openSignup();
    const address = email();
    await accounts.signup({ email: address, accepted: true });
    const [link] = await deliver();
    const [user] = await db.select().from(users);
    if (link === undefined || user === undefined) throw new Error('No setup');
    await db.transaction((tx) =>
      mintResetGrant(tx, { userId: user.id, actorUserId: null, now: now() }),
    );
    expect(
      await accounts.verifyEmail({ token: tokenOf(link), password: PASSWORD }),
    ).toBe('ok');
  });

  it('closes when the Free workspace cap is reached', async () => {
    await openSignup(1);
    await db.insert(workspaces).values({ name: 'Taken', plan: 'free' });
    expect(await accounts.signup({ email: email(), accepted: true })).toBe(
      'full',
    );
    expect(await db.select().from(users)).toEqual([]);
  });

  it('keeps the account unconfirmed and the link usable when the cap fills before confirming', async () => {
    await openSignup(1);
    const token = await linkFor(email());
    const [taken] = await db
      .insert(workspaces)
      .values({ name: 'Taken', plan: 'free' })
      .returning({ id: workspaces.id });
    expect(await accounts.verifyEmail({ token, password: PASSWORD })).toBe(
      'full',
    );
    const [user] = await db.select().from(users);
    expect(user?.emailVerifiedAt).toBeNull();
    expect(
      await db
        .select()
        .from(workspaces)
        .where(
          and(eq(workspaces.plan, 'free'), sql`${workspaces.name} <> 'Taken'`),
        ),
    ).toEqual([]);
    await db.delete(workspaces).where(eq(workspaces.id, taken?.id ?? ''));
    expect(await accounts.verifyEmail({ token, password: PASSWORD })).toBe(
      'ok',
    );
  });

  it('refuses sign-up once the address has spent its allowance', async () => {
    await openSignup();
    const address = email();
    for (let attempt = 0; attempt < AUTH_RATE_IDENTITY_MAX; attempt += 1)
      expect(await accounts.signup({ email: address, accepted: true })).toBe(
        'sent',
      );
    expect(await accounts.signup({ email: address, accepted: true })).toBe(
      'limited',
    );
  });

  it('refuses invented confirmation links without hashing, then limits them', async () => {
    const token = 'a'.repeat(ACCOUNT_TOKEN_LENGTH);
    const before = hashed;
    for (let attempt = 0; attempt < AUTH_RATE_IDENTITY_MAX; attempt += 1)
      expect(await accounts.verifyEmail({ token, password: PASSWORD })).toBe(
        'invalid',
      );
    expect(hashed).toBe(before);
    expect(await accounts.verifyEmail({ token, password: PASSWORD })).toBe(
      'limited',
    );
  });

  it('keeps an earlier link working after a resend, and stops issuing at the live link cap', async () => {
    await openSignup();
    const address = email();
    const links: string[] = [];
    for (let round = 0; round <= VERIFY_LIVE_LINKS_MAX; round += 1) {
      await accounts.signup({ email: address, accepted: true });
      links.push(...(await deliver()));
      afterCooldown();
    }
    expect(links).toHaveLength(VERIFY_LIVE_LINKS_MAX);
    const [first, second] = links.map(tokenOf);
    expect(
      await accounts.verifyEmail({ token: first ?? '', password: PASSWORD }),
    ).toBe('ok');
    expect(
      await accounts.verifyEmail({ token: second ?? '', password: PASSWORD }),
    ).toBe('invalid');
  });

  it('confirms while a resend runs for the same account, without revoking the link', async () => {
    await openSignup();
    const address = email();
    const token = await linkFor(address);
    afterCooldown();
    await accounts.signup({ email: address, accepted: true });
    const [user] = await db.select().from(users);
    if (user === undefined) throw new Error('No user');
    const release = await hold((tx) =>
      tx.select().from(users).where(eq(users.id, user.id)).for('update'),
    );
    const confirming = accounts.verifyEmail({ token, password: PASSWORD });
    const resending = deliver();
    try {
      await untilWaiting(2);
    } finally {
      await release();
    }
    const [outcome] = await Promise.all([confirming, resending]);
    expect(outcome).toBe('ok');
  });

  it('finishes a public resend and a confirmation for the same pending account without deadlocking', async () => {
    await openSignup();
    const address = email();
    const token = await linkFor(address);
    afterCooldown();
    const release = await hold(lockSignups);
    let resending: Promise<unknown> | undefined;
    let confirming: Promise<unknown> | undefined;
    try {
      resending = accounts.signup({ email: address, accepted: true });
      await untilWaiting(1);
      confirming = accounts.verifyEmail({ token, password: PASSWORD });
      await untilWaiting(2);
    } finally {
      await release();
    }
    expect(await Promise.all([resending, confirming])).toEqual(['sent', 'ok']);
  });

  it('frees a live-link slot when a send is definitively rejected', async () => {
    await openSignup();
    const address = email();
    for (let round = 0; round < VERIFY_LIVE_LINKS_MAX; round += 1) {
      await accounts.signup({ email: address, accepted: true });
      expect(await deliver(() => Promise.reject(REJECTION))).toEqual([]);
      afterCooldown();
    }
    await accounts.signup({ email: address, accepted: true });
    const [link] = await deliver();
    if (link === undefined) throw new Error('No confirmation sent');
    expect(
      await accounts.verifyEmail({ token: tokenOf(link), password: PASSWORD }),
    ).toBe('ok');
  });

  it('finalizes a rejected resend while the account confirms through an earlier link', async () => {
    await openSignup();
    const address = email();
    const token = await linkFor(address);
    afterCooldown();
    await accounts.signup({ email: address, accepted: true });
    let failed = '';
    let release = (): Promise<void> => Promise.resolve();
    const resending = deliver(async (mail) => {
      failed = tokenOf(mail.link);
      release = await hold((tx) =>
        tx
          .select()
          .from(accountTokens)
          .where(eq(accountTokens.tokenDigest, accountDigest(failed)))
          .for('update'),
      );
      throw REJECTION;
    });
    let confirming: Promise<unknown> | undefined;
    try {
      await untilWaiting(1);
      confirming = accounts.verifyEmail({ token, password: PASSWORD });
      await untilWaiting(2);
    } finally {
      await release();
    }
    expect(await Promise.all([resending, confirming])).toEqual([[], 'ok']);
    const [user] = await db.select().from(users);
    expect(user?.emailVerifiedAt).not.toBeNull();
    const [grant] = await db
      .select({ revokedAt: accountTokens.revokedAt })
      .from(accountTokens)
      .where(eq(accountTokens.tokenDigest, accountDigest(failed)));
    expect(grant?.revokedAt).not.toBeNull();
  });

  it('keeps the slot when a send may have reached the recipient', async () => {
    await openSignup();
    const address = email();
    for (let round = 0; round < VERIFY_LIVE_LINKS_MAX; round += 1) {
      await accounts.signup({ email: address, accepted: true });
      await deliver(() =>
        Promise.reject(new Error('Email delivery timed out')),
      );
      afterCooldown();
    }
    await accounts.signup({ email: address, accepted: true });
    expect(await deliver()).toEqual([]);
  });

  it('refuses a link that expires while the confirmation waits for capacity', async () => {
    await openSignup();
    const token = await linkFor(email());
    const release = await hold(lockSignups);
    const confirming = accounts.verifyEmail({ token, password: PASSWORD });
    try {
      await untilWaiting(1);
      clock = new Date(clock.getTime() + VERIFY_LINK_MS);
    } finally {
      await release();
    }
    expect(await confirming).toBe('invalid');
    expect(await freeWorkspaces()).toBe(0);
    const [user] = await db.select().from(users);
    expect(user?.emailVerifiedAt).toBeNull();
  });

  it('gives the last slot to one of two competing confirmations, and the other link stays usable', async () => {
    await openSignup(1);
    const tokens = [await linkFor(email()), await linkFor(email())];
    const release = await hold(lockSignups);
    const outcomes = tokens.map((token) =>
      accounts.verifyEmail({ token, password: PASSWORD }),
    );
    try {
      await untilWaiting(2);
    } finally {
      await release();
    }
    const settled = await Promise.all(outcomes);
    expect([...settled].sort()).toEqual(['full', 'ok']);
    expect(await freeWorkspaces()).toBe(1);
    await openSignup(2);
    const loser = tokens[settled.indexOf('full')] ?? '';
    expect(
      await accounts.verifyEmail({ token: loser, password: PASSWORD }),
    ).toBe('ok');
  });

  it('applies a cap the Super admin lowers while a confirmation waits', async () => {
    await openSignup(2);
    await db.insert(workspaces).values({ name: 'Taken', plan: 'free' });
    const token = await linkFor(email());
    const release = await hold(lockSignups);
    const confirming = accounts.verifyEmail({ token, password: PASSWORD });
    try {
      await untilWaiting(1);
      await openSignup(1);
    } finally {
      await release();
    }
    expect(await confirming).toBe('full');
    expect(await freeWorkspaces()).toBe(1);
  });

  it('serializes a Super admin plan move with a confirmation, and the move overrides the cap', async () => {
    await openSignup(1);
    const token = await linkFor(email());
    const actor = await superAdmin();
    const workspaceId = await unlimitedWorkspace();
    const plans = createAccountAdmin({ db, redis, now, namespace });
    const release = await hold(lockSignups);
    const confirming = accounts.verifyEmail({ token, password: PASSWORD });
    let moving: ReturnType<typeof plans.setWorkspacePlan> | undefined;
    try {
      await untilWaiting(1);
      moving = plans.setWorkspacePlan({
        input: { workspaceId, plan: 'free' },
        authorize: () => Promise.resolve(actor),
      });
      await untilWaiting(2);
    } finally {
      await release();
    }
    expect(await confirming).toBe('ok');
    expect(await moving).toEqual({ status: 'ok' });
    expect(await freeWorkspaces()).toBe(2);
  });
});

describe('invitations for addresses without a confirmed account', () => {
  const members = () =>
    createMembers({
      passwords: testPasswordHasher(),
      db,
      redis,
      now,
      namespace,
    });

  async function signedUpOwner() {
    const address = email();
    expect(
      await accounts.verifyEmail({
        token: await linkFor(address),
        password: PASSWORD,
      }),
    ).toBe('ok');
    const session = await accounts.login({
      email: address,
      password: PASSWORD,
      address: null,
    });
    if (session === null) throw new Error('Owner cannot sign in');
    const [membership] = await db
      .select({ workspaceId: memberships.workspaceId })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(users.email, address));
    if (membership === undefined) throw new Error('Owner has no workspace');
    return { session: session.token, workspaceId: membership.workspaceId };
  }

  async function invite(
    owner: { session: string; workspaceId: string },
    address: string,
    role: 'member' | 'admin',
  ) {
    const issued = await members().change(owner.session, {
      kind: 'invite',
      workspaceId: owner.workspaceId,
      email: address,
      role,
      password: PASSWORD,
    });
    if (issued.status !== 'invited') throw new Error(issued.status);
    return issued.token;
  }

  async function account(address: string) {
    const [user] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${address}`);
    return user;
  }

  const roles = (userId: string) =>
    db
      .select({
        workspaceId: memberships.workspaceId,
        role: memberships.role,
      })
      .from(memberships)
      .where(eq(memberships.userId, userId));

  it('gives a pending sign-up its own Free workspace when the inviting owner opens their own invitation', async () => {
    await openSignup();
    const owner = await signedUpOwner();
    const victim = email();
    const victimLink = await linkFor(victim);
    const token = await invite(owner, victim, 'member');
    expect(
      await members().accept({
        token,
        password: 'chosen-by-the-inviter',
        session: null,
      }),
    ).toEqual({ status: 'confirm' });
    const pending = await account(victim);
    if (pending === undefined) throw new Error('No pending account');
    expect(pending.emailVerifiedAt).toBeNull();
    expect(
      await accounts.login({
        email: victim,
        password: 'chosen-by-the-inviter',
        address: null,
      }),
    ).toBeNull();
    expect(
      await db.select().from(sessions).where(eq(sessions.userId, pending.id)),
    ).toEqual([]);
    expect(await roles(pending.id)).toEqual([]);
    expect(
      await accounts.verifyEmail({ token: victimLink, password: PASSWORD }),
    ).toBe('ok');
    expect(
      await accounts.login({
        email: victim,
        password: PASSWORD,
        address: null,
      }),
    ).not.toBeNull();
    const joined = await roles(pending.id);
    expect(joined).toHaveLength(1);
    expect(joined[0]?.role).toBe('owner');
    expect(joined[0]?.workspaceId).not.toBe(owner.workspaceId);
    expect(
      await db
        .select({
          acceptedBy: invitations.acceptedBy,
          acceptedAt: invitations.acceptedAt,
        })
        .from(invitations)
        .where(eq(invitations.email, victim)),
    ).toEqual([{ acceptedBy: null, acceptedAt: null }]);
  });

  it('creates no confirmed account for a new address until the emailed link is used', async () => {
    await openSignup();
    const owner = await signedUpOwner();
    const address = email();
    const workspacesBefore = await freeWorkspaces();
    const token = await invite(owner, address, 'admin');
    expect(
      await members().accept({
        token,
        password: 'chosen-by-the-inviter',
        session: null,
      }),
    ).toEqual({ status: 'confirm' });
    const created = await account(address);
    if (created === undefined) throw new Error('No account');
    expect(created.emailVerifiedAt).toBeNull();
    expect(await roles(created.id)).toEqual([]);
    expect(
      await accounts.login({
        email: address,
        password: 'chosen-by-the-inviter',
        address: null,
      }),
    ).toBeNull();
    const [link, ...others] = await deliver();
    if (link === undefined) throw new Error('No confirmation sent');
    expect(others).toEqual([]);
    expect(
      await accounts.verifyEmail({ token: tokenOf(link), password: PASSWORD }),
    ).toBe('ok');
    expect(await roles(created.id)).toEqual([
      { workspaceId: owner.workspaceId, role: 'admin' },
    ]);
    expect(await freeWorkspaces()).toBe(workspacesBefore);
    expect(
      await accounts.login({
        email: address,
        password: PASSWORD,
        address: null,
      }),
    ).not.toBeNull();
    expect(await members().accept({ token, session: null })).toEqual({
      status: 'invalid',
    });
  });

  it('refuses to accept for a new address while System email is off', async () => {
    await openSignup();
    const owner = await signedUpOwner();
    const address = email();
    const token = await invite(owner, address, 'member');
    await admin({ email: { settings: null, password: null } });
    expect(await members().accept({ token, session: null })).toEqual({
      status: 'no-email',
    });
    expect(await account(address)).toBeUndefined();
  });

  it('confirms without joining or opening a workspace when the invitation was revoked first', async () => {
    await openSignup();
    const owner = await signedUpOwner();
    const address = email();
    const workspacesBefore = await freeWorkspaces();
    const token = await invite(owner, address, 'member');
    expect(await members().accept({ token, session: null })).toEqual({
      status: 'confirm',
    });
    const [row] = await db
      .select({ id: invitations.id })
      .from(invitations)
      .where(eq(invitations.email, address));
    if (row === undefined) throw new Error('No invitation');
    expect(
      await members().change(owner.session, {
        kind: 'revoke',
        workspaceId: owner.workspaceId,
        invitationId: row.id,
        password: PASSWORD,
      }),
    ).toEqual({ status: 'ok' });
    const [link] = await deliver();
    if (link === undefined) throw new Error('No confirmation sent');
    expect(
      await accounts.verifyEmail({ token: tokenOf(link), password: PASSWORD }),
    ).toBe('ok');
    const joined = await account(address);
    if (joined === undefined) throw new Error('No account');
    expect(await roles(joined.id)).toEqual([]);
    expect(await freeWorkspaces()).toBe(workspacesBefore);
  });

  it('keeps a first-owner invitation usable when a pending sign-up confirms through its own link', async () => {
    await openSignup();
    const address = email();
    const token = await linkFor(address);
    const workspaceId = await unlimitedWorkspace();
    const actor = await superAdmin();
    const invitation = await db.transaction((tx) =>
      issueOwnerInvitation(tx, {
        workspaceId,
        email: address,
        issuer: actor,
        now: now(),
      }),
    );
    expect(
      await members().accept({ token: invitation.token, session: null }),
    ).toEqual({ status: 'confirm' });
    expect(
      await db
        .select()
        .from(memberships)
        .where(eq(memberships.workspaceId, workspaceId)),
    ).toEqual([]);
    expect(await accounts.verifyEmail({ token, password: PASSWORD })).toBe(
      'ok',
    );
    const workspaceMembers = () =>
      db
        .select({ role: memberships.role })
        .from(memberships)
        .where(eq(memberships.workspaceId, workspaceId));
    expect(await workspaceMembers()).toEqual([]);
    expect(await freeWorkspaces()).toBe(1);
    const session = await accounts.login({
      email: address,
      password: PASSWORD,
      address: null,
    });
    if (session === null) throw new Error('Cannot sign in');
    expect(
      await members().accept({
        token: invitation.token,
        session: session.token,
      }),
    ).toEqual({ status: 'ok' });
    expect(await workspaceMembers()).toEqual([{ role: 'owner' }]);
  });

  it('serializes a sign-up and an invitation for the same new address, answering both normally', async () => {
    await openSignup();
    const address = email();
    const workspaceId = await unlimitedWorkspace();
    const actor = await superAdmin();
    const invitation = await db.transaction((tx) =>
      issueOwnerInvitation(tx, {
        workspaceId,
        email: address,
        issuer: actor,
        now: now(),
      }),
    );
    const release = await hold((tx) => lockRecipient(tx, address));
    const signingUp = accounts.signup({ email: address, accepted: true });
    const accepting = members().accept({
      token: invitation.token,
      session: null,
    });
    try {
      await untilWaiting(2);
    } finally {
      await release();
    }
    expect(await Promise.all([signingUp, accepting])).toEqual([
      'sent',
      { status: 'confirm' },
    ]);
    expect((await account(address))?.emailVerifiedAt).toBeNull();
    expect(await deliver()).toHaveLength(1);
  });
});
