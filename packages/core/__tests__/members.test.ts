import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createAccounts } from '../src/accounts/createAccounts.ts';
import { createMembers } from '../src/accounts/createMembers.ts';
import { runVerifyMail } from '../src/accounts/runVerifyMail.ts';
import { accountDigest } from '../src/accounts/accountDigest.ts';
import {
  DEFAULT_WORKSPACE_ID,
  ACCOUNT_SESSION_MS,
  AUTH_RATE_ADDRESS_MAX,
  AUTH_RATE_GLOBAL_MAX,
  MEMBERS_LOCK_PREFIX,
} from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import {
  invitations,
  memberships,
  users,
  sessions,
  workspaces,
} from '../src/db/schema.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { createLogger } from '../src/logger/createLogger.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import { testPasswordHasher } from '../src/testing/testPasswordHasher.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { readAdminSettings } from '../src/settings/readAdminSettings.ts';
import { writeAdminSettings } from '../src/settings/writeAdminSettings.ts';

const now = () => new Date('2026-10-15T12:00:00Z');
const password = 'invented-members-password';
const namespace = `test:members:${randomUUID()}`;
const redis = createRedis(loadConfig().REDIS_URL);
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let service: ReturnType<typeof createMembers>;
let accounts: ReturnType<typeof createAccounts>;
let hash: string;
let owner: { id: string; token: string };
let admin: { id: string; token: string };

async function person(email: string, role: 'owner' | 'admin' | 'member') {
  const [user] = await db
    .insert(users)
    .values({
      email,
      passwordHash: hash,
      passwordChangedAt: now(),
      superAdmin: false,
    })
    .returning();
  if (user === undefined) throw new Error('User missing');
  await db
    .insert(memberships)
    .values({ workspaceId: DEFAULT_WORKSPACE_ID, userId: user.id, role });
  const token = randomBytes(32).toString('base64url');
  await db.insert(sessions).values({
    userId: user.id,
    tokenDigest: accountDigest(token),
    expiresAt: new Date(now().getTime() + ACCOUNT_SESSION_MS),
  });
  return { id: user.id, token };
}
async function confirmEmail() {
  const links: string[] = [];
  await runVerifyMail({
    db,
    key: undefined,
    appUrl: 'https://openlisten.example',
    now,
    logger: createLogger({ name: 'test', level: 'silent' }),
    send: (smtp, mail) => {
      links.push(mail.link);
      return Promise.resolve();
    },
    rejected: () => false,
  });
  const [link] = links;
  if (link === undefined) throw new Error('No confirmation sent');
  const token = new URLSearchParams(new URL(link).hash.slice(1)).get('token');
  return accounts.verifyEmail({ token, password });
}
const change = (extra: Record<string, unknown>) => ({
  workspaceId: DEFAULT_WORKSPACE_ID,
  password,
  address: null,
  ...extra,
});

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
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
    now(),
    () => Promise.resolve(true),
  );
  if (written.status !== 'ok') throw new Error(written.status);
  hash = await testPasswordHasher().hash(password);
  service = createMembers({
    passwords: testPasswordHasher(),
    db,
    redis,
    now,
    namespace,
  });
  accounts = createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    now,
    namespace,
  });
});
beforeEach(async () => {
  await db.delete(invitations);
  await db.delete(users);
  owner = await person('owner@example.test', 'owner');
  admin = await person('admin@example.test', 'admin');
});
afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

describe('workspace membership service', () => {
  it('lets an ordinary owner issue an invitation', async () => {
    expect(
      await service.change(
        owner.token,
        change({ kind: 'invite', email: 'new@example.test', role: 'member' }),
      ),
    ).toMatchObject({ status: 'invited' });
    expect(await db.select().from(invitations)).toHaveLength(1);
  });
  it('refuses an admin or wrong password without issuing anything', async () => {
    const input = change({
      kind: 'invite',
      email: 'new@example.test',
      role: 'member',
    });
    expect(await service.change(admin.token, input)).toEqual({
      status: 'forbidden',
    });
    expect(
      await service.change(owner.token, { ...input, password: 'wrong' }),
    ).toEqual({ status: 'password' });
    expect(await db.select().from(invitations)).toHaveLength(0);
  });
  it('replaces an invite atomically, stores a digest and consumes once', async () => {
    const input = change({
      kind: 'invite',
      email: ' NEW@example.test ',
      role: 'member',
    });
    const first = await service.change(owner.token, input);
    const next = await service.change(owner.token, input);
    if (first.status !== 'invited' || next.status !== 'invited')
      throw new Error('No invite');
    expect(JSON.stringify(await db.select().from(invitations))).not.toContain(
      next.token,
    );
    expect(await service.accept({ token: first.token, session: null })).toEqual(
      { status: 'invalid' },
    );
    expect(await service.accept({ token: next.token, session: null })).toEqual({
      status: 'confirm',
    });
    expect(await confirmEmail()).toBe('ok');
    expect(await service.accept({ token: next.token, session: null })).toEqual({
      status: 'invalid',
    });
    const [joined] = await db
      .select()
      .from(users)
      .where(eq(users.email, 'new@example.test'));
    if (joined === undefined) throw new Error('No user');
    expect(joined.superAdmin).toBe(false);
    expect(
      await db
        .select()
        .from(memberships)
        .where(eq(memberships.userId, joined.id)),
    ).toMatchObject([{ role: 'member' }]);
  });
  it('requires matching existing login and never overwrites its password', async () => {
    const existing = await person('existing@example.test', 'member');
    await db.delete(memberships).where(eq(memberships.userId, existing.id));
    const invite = await service.change(
      owner.token,
      change({ kind: 'invite', email: 'existing@example.test', role: 'admin' }),
    );
    if (invite.status !== 'invited') throw new Error('No invite');
    expect(
      await service.accept({ token: invite.token, session: null }),
    ).toEqual({ status: 'sign-in' });
    expect(await service.inspect(invite.token, admin.token, null)).toEqual({
      status: 'wrong-account',
    });
    expect(
      await service.accept({ token: invite.token, session: admin.token }),
    ).toEqual({ status: 'wrong-account' });
    expect(
      await service.accept({ token: invite.token, session: existing.token }),
    ).toEqual({ status: 'ok' });
    expect(
      (await db.select().from(users).where(eq(users.id, existing.id)))[0]
        ?.passwordHash,
    ).toBe(hash);
  });
  it('refuses a demoted inviter, and an expired invitation', async () => {
    const invite = await service.change(
      owner.token,
      change({ kind: 'invite', email: 'new@example.test', role: 'member' }),
    );
    if (invite.status !== 'invited') throw new Error('No invite');
    await db
      .update(memberships)
      .set({ role: 'member' })
      .where(eq(memberships.userId, owner.id));
    expect(
      await service.accept({ token: invite.token, session: null }),
    ).toEqual({ status: 'invalid' });
    await db
      .update(memberships)
      .set({ role: 'owner' })
      .where(eq(memberships.userId, owner.id));
    await db.update(invitations).set({ expiresAt: now() });
    expect(
      await service.accept({ token: invite.token, session: null }),
    ).toEqual({ status: 'invalid' });
  });
  it('protects the last owner, transfers atomically and makes removal effective', async () => {
    expect(
      await service.change(owner.token, change({ kind: 'leave' })),
    ).toEqual({ status: 'last-owner' });
    expect(
      await service.change(
        owner.token,
        change({ kind: 'transfer', userId: admin.id }),
      ),
    ).toEqual({ status: 'ok' });
    expect(
      await service.change(
        owner.token,
        change({ kind: 'remove', userId: admin.id }),
      ),
    ).toEqual({ status: 'forbidden' });
    expect(
      await service.change(
        admin.token,
        change({ kind: 'remove', userId: owner.id }),
      ),
    ).toEqual({ status: 'ok' });
    expect(await service.list(owner.token, DEFAULT_WORKSPACE_ID)).toBeNull();
    expect(
      await db.select().from(users).where(eq(users.id, owner.id)),
    ).toHaveLength(1);
  });
  it('serializes concurrent owners leaving so one remains', async () => {
    await db
      .update(memberships)
      .set({ role: 'owner' })
      .where(eq(memberships.userId, admin.id));
    const results = await Promise.all([
      service.change(owner.token, change({ kind: 'leave' })),
      service.change(admin.token, change({ kind: 'leave' })),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      'last-owner',
      'ok',
    ]);
    expect(
      await db
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, DEFAULT_WORKSPACE_ID),
            eq(memberships.role, 'owner'),
          ),
        ),
    ).toHaveLength(1);
  });
  it('rejects cross-workspace targets and leaves unrelated memberships intact', async () => {
    const [workspace] = await db
      .insert(workspaces)
      .values({ name: 'Other' })
      .returning();
    if (workspace === undefined) throw new Error('No workspace');
    await db
      .insert(memberships)
      .values({ workspaceId: workspace.id, userId: admin.id, role: 'owner' });
    expect(
      await service.change(
        owner.token,
        change({ kind: 'remove', workspaceId: workspace.id, userId: admin.id }),
      ),
    ).toEqual({ status: 'forbidden' });
    expect(
      await service.change(
        owner.token,
        change({ kind: 'remove', userId: admin.id }),
      ),
    ).toEqual({ status: 'ok' });
    expect(
      await db
        .select()
        .from(memberships)
        .where(eq(memberships.workspaceId, workspace.id)),
    ).toHaveLength(1);
  });
});

describe('membership races and boundary failures', () => {
  async function heldMembershipLock() {
    let open: () => void = () => undefined;
    let release: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      open = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const done = db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${MEMBERS_LOCK_PREFIX + DEFAULT_WORKSPACE_ID},0))`,
      );
      open();
      await gate;
    });
    await ready;
    return { release, done };
  }
  async function untilWaiting() {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const [row] = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from pg_stat_activity where datname=current_database() and wait_event_type='Lock'`,
      );
      if (row !== undefined && row.waiting > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('No waiting mutation');
  }
  it('rechecks a demoted owner after waiting for the membership lock', async () => {
    const held = await heldMembershipLock();
    const pending = service.change(
      owner.token,
      change({ kind: 'role', userId: admin.id, role: 'member' }),
    );
    try {
      await untilWaiting();
      await db
        .update(memberships)
        .set({ role: 'member' })
        .where(eq(memberships.userId, owner.id));
    } finally {
      held.release();
      await held.done;
    }
    expect(await pending).toEqual({ status: 'forbidden' });
    expect(
      (
        await db
          .select()
          .from(memberships)
          .where(eq(memberships.userId, admin.id))
      )[0]?.role,
    ).toBe('admin');
  });
  it('rechecks the inviter after acceptance waits, without creating a user', async () => {
    const invite = await service.change(
      owner.token,
      change({ kind: 'invite', email: 'waiting@example.test', role: 'member' }),
    );
    if (invite.status !== 'invited') throw new Error('No invite');
    const held = await heldMembershipLock();
    const pending = service.accept({ token: invite.token, session: null });
    try {
      await untilWaiting();
      await db
        .update(memberships)
        .set({ role: 'admin' })
        .where(eq(memberships.userId, owner.id));
    } finally {
      held.release();
      await held.done;
    }
    expect(await pending).toEqual({ status: 'invalid' });
    expect(
      await db
        .select()
        .from(users)
        .where(eq(users.email, 'waiting@example.test')),
    ).toHaveLength(0);
    expect((await db.select().from(invitations))[0]?.acceptedAt).toBeNull();
  });
  it('creates one unconfirmed account when acceptances race, and joins once confirmed', async () => {
    const invite = await service.change(
      owner.token,
      change({ kind: 'invite', email: 'race@example.test', role: 'admin' }),
    );
    if (invite.status !== 'invited') throw new Error('No invite');
    const results = await Promise.all([
      service.accept({ token: invite.token, session: null }),
      service.accept({ token: invite.token, session: null }),
    ]);
    expect(results).toEqual([{ status: 'confirm' }, { status: 'confirm' }]);
    const created = await db
      .select()
      .from(users)
      .where(eq(users.email, 'race@example.test'));
    expect(created).toMatchObject([{ emailVerifiedAt: null }]);
    const [invitee] = created;
    if (invitee === undefined) throw new Error('No user');
    expect(await confirmEmail()).toBe('ok');
    expect(
      await db
        .select({ role: memberships.role })
        .from(memberships)
        .where(eq(memberships.userId, invitee.id)),
    ).toEqual([{ role: 'admin' }]);
  });
  it('keeps the existing invite when replacement password is refused', async () => {
    const request = change({
      kind: 'invite',
      email: 'keep@example.test',
      role: 'member',
    });
    const invite = await service.change(owner.token, request);
    if (invite.status !== 'invited') throw new Error('No invite');
    const before = await db.select().from(invitations);
    expect(
      await service.change(owner.token, { ...request, password: 'wrong' }),
    ).toEqual({ status: 'password' });
    expect(await db.select().from(invitations)).toEqual(before);
  });
  it('refuses owner invitations, owner role edits and malformed passwords', async () => {
    expect(
      await service.change(
        owner.token,
        change({ kind: 'invite', email: 'owner2@example.test', role: 'owner' }),
      ),
    ).toEqual({ status: 'invalid' });
    expect(
      await service.change(
        owner.token,
        change({ kind: 'role', userId: admin.id, role: 'owner' }),
      ),
    ).toEqual({ status: 'invalid' });
    expect(
      await service.change(
        owner.token,
        change({ kind: 'remove', userId: admin.id, password: 42 }),
      ),
    ).toEqual({ status: 'invalid' });
  });
  it('revokes a link without deleting it, and rejects foreign ids', async () => {
    const invite = await service.change(
      owner.token,
      change({ kind: 'invite', email: 'revoke@example.test', role: 'member' }),
    );
    if (invite.status !== 'invited') throw new Error('No invite');
    const [row] = await db.select().from(invitations);
    if (row === undefined) throw new Error('No row');
    expect(
      await service.change(
        owner.token,
        change({ kind: 'revoke', invitationId: randomUUID() }),
      ),
    ).toEqual({ status: 'invalid' });
    expect(
      await service.change(
        owner.token,
        change({ kind: 'revoke', invitationId: row.id }),
      ),
    ).toEqual({ status: 'ok' });
    expect(await service.inspect(invite.token, null, null)).toEqual({
      status: 'invalid',
    });
    expect(await db.select().from(invitations)).toHaveLength(1);
  });
});

describe('review regressions', () => {
  it('transfers ownership between ordinary accounts and protects the last enabled owner', async () => {
    expect(
      await service.change(
        owner.token,
        change({ kind: 'transfer', userId: admin.id }),
      ),
    ).toEqual({ status: 'ok' });
    expect(
      await service.change(admin.token, change({ kind: 'leave' })),
    ).toEqual({ status: 'last-owner' });
    const [current] = await db
      .select()
      .from(memberships)
      .where(eq(memberships.userId, admin.id));
    expect(current?.role).toBe('owner');
    expect(
      await service.change(owner.token, change({ kind: 'leave' })),
    ).toEqual({ status: 'ok' });
  });

  it('serializes removal against demotion without losing the last owner', async () => {
    await db
      .update(memberships)
      .set({ role: 'owner' })
      .where(eq(memberships.userId, admin.id));
    const results = await Promise.all([
      service.change(owner.token, change({ kind: 'remove', userId: admin.id })),
      service.change(
        admin.token,
        change({ kind: 'role', userId: owner.id, role: 'admin' }),
      ),
    ]);
    expect(results.filter((result) => result.status === 'ok')).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'forbidden'),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, DEFAULT_WORKSPACE_ID),
            eq(memberships.role, 'owner'),
          ),
        ),
    ).toHaveLength(1);
  });

  it('serializes transfer against its target leaving', async () => {
    const results = await Promise.all([
      service.change(
        owner.token,
        change({ kind: 'transfer', userId: admin.id }),
      ),
      service.change(admin.token, change({ kind: 'leave' })),
    ]);
    expect(results.filter((result) => result.status === 'ok')).toHaveLength(1);
    expect(
      results.some(
        (result) =>
          result.status === 'last-owner' || result.status === 'invalid',
      ),
    ).toBe(true);
    expect(
      await db
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, DEFAULT_WORKSPACE_ID),
            eq(memberships.role, 'owner'),
          ),
        ),
    ).toHaveLength(1);
  });

  it('treats an expired session as anonymous for new and existing invitees', async () => {
    const invite = await service.change(
      owner.token,
      change({
        kind: 'invite',
        email: 'stale-new@example.test',
        role: 'member',
      }),
    );
    if (invite.status !== 'invited') throw new Error('No invite');
    await db
      .update(sessions)
      .set({ expiresAt: new Date(now().getTime() - 1) })
      .where(eq(sessions.userId, admin.id));
    expect(
      await service.inspect(invite.token, admin.token, null),
    ).toMatchObject({
      status: 'ready',
      signedIn: false,
    });
    expect(
      await service.accept({ token: invite.token, session: admin.token }),
    ).toEqual({ status: 'confirm' });
    await db.delete(memberships).where(eq(memberships.userId, admin.id));
    const existing = await service.change(
      owner.token,
      change({ kind: 'invite', email: 'admin@example.test', role: 'member' }),
    );
    if (existing.status !== 'invited') throw new Error('No invite');
    expect(
      await service.inspect(existing.token, admin.token, null),
    ).toMatchObject({
      status: 'ready',
      signedIn: false,
    });
    expect(
      await service.accept({ token: existing.token, session: admin.token }),
    ).toEqual({ status: 'sign-in' });
  });

  it('does not exhaust inspection on expected wrong-account responses', async () => {
    const invite = await service.change(
      owner.token,
      change({
        kind: 'invite',
        email: 'inspection@example.test',
        role: 'member',
      }),
    );
    if (invite.status !== 'invited') throw new Error('No invite');
    for (let index = 0; index < 15; index += 1) {
      expect(await service.inspect(invite.token, admin.token, null)).toEqual({
        status: 'wrong-account',
      });
    }
    expect(await service.inspect(invite.token, null, null)).toMatchObject({
      status: 'ready',
    });
  });

  it('does not list invitations whose inviter has lost ownership', async () => {
    const invite = await service.change(
      owner.token,
      change({
        kind: 'invite',
        email: 'old-inviter@example.test',
        role: 'member',
      }),
    );
    if (invite.status !== 'invited') throw new Error('No invite');
    await db
      .update(memberships)
      .set({ role: 'owner' })
      .where(eq(memberships.userId, admin.id));
    await db
      .update(memberships)
      .set({ role: 'admin' })
      .where(eq(memberships.userId, owner.id));
    expect(
      (await service.list(admin.token, DEFAULT_WORKSPACE_ID))?.pending,
    ).toEqual([]);
    expect(
      await service.accept({ token: invite.token, session: null }),
    ).toEqual({ status: 'invalid' });
    expect(await db.select().from(invitations)).toHaveLength(1);
  });
});

describe('invitation inspection limits', () => {
  const unknownToken = () => randomBytes(32).toString('base64url');
  const limitedServices: string[] = [];

  function limited() {
    const scope = `test:members-inspect:${randomUUID()}`;
    limitedServices.push(scope);
    return createMembers({
      passwords: testPasswordHasher(),
      db,
      redis,
      now,
      namespace: scope,
    });
  }

  async function invite(email: string) {
    const issued = await service.change(
      owner.token,
      change({ kind: 'invite', email, role: 'member' }),
    );
    if (issued.status !== 'invited') throw new Error('No invite');
    return issued.token;
  }

  afterAll(async () => {
    for (const scope of limitedServices) {
      const keys = await redis.keys(`${scope}:*`);
      if (keys.length > 0) await redis.del(...keys);
    }
  });

  it('answers busy for valid and unknown tokens alike once distinct unknown tokens spend the shared ceiling', async () => {
    const members = limited();
    const valid = await invite('valid@example.test');
    for (let attempt = 0; attempt < AUTH_RATE_GLOBAL_MAX; attempt += 1)
      expect(await members.inspect(unknownToken(), null, null)).toEqual({
        status: 'invalid',
      });
    expect(await members.inspect(valid, null, null)).toEqual({
      status: 'busy',
    });
    expect(await members.inspect(unknownToken(), null, null)).toEqual({
      status: 'busy',
    });
  });

  it('holds one trusted address to its own allowance while another address still inspects', async () => {
    const members = limited();
    const valid = await invite('second@example.test');
    for (let attempt = 0; attempt < AUTH_RATE_ADDRESS_MAX; attempt += 1)
      await members.inspect(unknownToken(), null, '203.0.113.7');
    expect(await members.inspect(valid, null, '203.0.113.7')).toEqual({
      status: 'busy',
    });
    expect(await members.inspect(valid, null, '203.0.113.8')).toMatchObject({
      status: 'ready',
      email: 'second@example.test',
    });
    expect(await members.inspect(valid, null, null)).toMatchObject({
      status: 'ready',
    });
  });

  it('keeps malformed and spent-token outcomes ahead of or after the limiter', async () => {
    const members = limited();
    expect(await members.inspect('short', null, null)).toEqual({
      status: 'invalid',
    });
    const expired = await invite('expired@example.test');
    await db
      .update(invitations)
      .set({ expiresAt: now() })
      .where(eq(invitations.email, 'expired@example.test'));
    const revoked = await invite('revoked@example.test');
    await db
      .update(invitations)
      .set({ revokedAt: now() })
      .where(eq(invitations.email, 'revoked@example.test'));
    const used = await invite('used@example.test');
    await db
      .update(invitations)
      .set({ acceptedAt: now() })
      .where(eq(invitations.email, 'used@example.test'));
    for (const token of [expired, revoked, used])
      expect(await members.inspect(token, null, null)).toEqual({
        status: 'invalid',
      });
  });
});
