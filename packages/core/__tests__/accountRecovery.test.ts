import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createAccountLimiter } from '../src/accounts/createAccountLimiter.ts';
import { createAccounts } from '../src/accounts/createAccounts.ts';
import { createLogger } from '../src/logger/createLogger.ts';
import { ensureRecoveryCode } from '../src/accounts/ensureRecoveryCode.ts';
import { mintResetGrant } from '../src/accounts/mintResetGrant.ts';
import { queueResetMail } from '../src/accounts/queueResetMail.ts';
import {
  AUTH_RATE_IDENTITY_MAX,
  AUTH_RATE_WINDOW_SECONDS,
  RESET_MAIL_COOLDOWN_MS,
} from '../src/constants.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  accountMail,
  accountTokens,
  adminState,
  securityEvents,
  users,
} from '../src/db/schema.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
const redis = createRedis(loadConfig().REDIS_URL);
const start = new Date('2026-10-28T12:00:00Z');
const namespace = `test:recovery:${randomUUID()}`;
const password = 'invented-owner-password';
const fresh = 'invented-recovered-password';
let accounts: ReturnType<typeof createAccounts>;

function at(ms: number) {
  return new Date(start.getTime() + ms);
}

const passwords = {
  hash: (value: string) => Promise.resolve(`test:${value}`),
  verify: (value: string, encoded: string) =>
    Promise.resolve(encoded === `test:${value}`),
};

function accountsAt(time: Date) {
  return createAccounts({ db, redis, now: () => time, namespace }, passwords);
}

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await initializeSettings(db);
  accounts = accountsAt(start);
});

beforeEach(async () => {
  await db.delete(accountMail);
  await db.delete(users);
  await db.delete(accountTokens);
  await db.delete(adminState);
});

afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

async function superAdmin() {
  const token = await accounts.issueToken({ purpose: 'bootstrap' });
  const email = `admin-${randomUUID()}@example.test`;
  expect(await accounts.bootstrap({ token, email, password })).toBe(true);
  const session = await accounts.login({ email, password, address: null });
  if (session === null) throw new Error('Login failed');
  const [user] = await db.select().from(users).where(eq(users.email, email));
  if (user === undefined) throw new Error('User missing');
  return { ...user, session: session.token };
}

async function member() {
  const [user] = await db
    .insert(users)
    .values({
      email: `member-${randomUUID()}@example.test`,
      passwordHash: 'invented-hash',
      passwordChangedAt: start,
    })
    .returning();
  if (user === undefined) throw new Error('User missing');
  return user;
}

async function recoveryCode(version: string, time = start) {
  const notice = await ensureRecoveryCode(
    db,
    { RECOVERY_VERSION: version },
    time,
  );
  if (notice?.code === null || notice?.code === undefined)
    throw new Error(`No code: ${String(notice?.kind)}`);
  return notice.code;
}

async function recoveryRows() {
  return db
    .select()
    .from(accountTokens)
    .where(eq(accountTokens.purpose, 'recovery'));
}

describe('recovery generations', () => {
  it('does nothing without a version and waits for first-account setup', async () => {
    expect(await ensureRecoveryCode(db, {}, start)).toBeNull();
    expect(
      (await ensureRecoveryCode(db, { RECOVERY_VERSION: '1' }, start))?.kind,
    ).toBe('notReady');
    expect(
      (await ensureRecoveryCode(db, { RECOVERY_VERSION: '0' }, start))?.kind,
    ).toBe('invalidVersion');
  });

  it('issues one code per version, never re-arms it, and replaces it only with a higher version', async () => {
    await superAdmin();
    const first = await recoveryCode('1');
    const again = await ensureRecoveryCode(
      db,
      { RECOVERY_VERSION: '1' },
      at(2 * 60 * 60 * 1000),
    );
    expect(again).toMatchObject({ kind: 'used', code: null });
    expect(await ensureRecoveryCode(db, {}, start)).toBeNull();
    expect(await recoveryRows()).toEqual([
      expect.objectContaining({ revokedAt: null, consumedAt: null }),
    ]);

    const second = await recoveryCode('3');
    expect(second).not.toBe(first);
    expect(
      (await ensureRecoveryCode(db, { RECOVERY_VERSION: '2' }, start))?.kind,
    ).toBe('used');
    const rows = await recoveryRows();
    expect(rows.filter((row) => row.revokedAt === null)).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(first);
    expect(JSON.stringify(rows)).not.toContain(second);
  });

  it('is never accepted as a setup code', async () => {
    await superAdmin();
    const code = await recoveryCode('1');
    await db.update(adminState).set({ bootstrapCompletedAt: null });
    expect(
      await accounts.bootstrap({
        token: code,
        email: `other-${randomUUID()}@example.test`,
        password,
      }),
    ).toBe(false);
  });
});

describe('recover', () => {
  it('needs an enabled super admin, and a wrong email does not use the code', async () => {
    const admin = await superAdmin();
    const other = await member();
    const code = await recoveryCode('1');
    for (const email of ['nobody@example.test', other.email])
      expect(
        await accounts.recover({ token: code, email, password: fresh }),
      ).toBe(false);
    await db
      .update(users)
      .set({ disabledAt: start })
      .where(eq(users.id, admin.id));
    expect(
      await accounts.recover({
        token: code,
        email: admin.email,
        password: fresh,
      }),
    ).toBe(false);
    await db
      .update(users)
      .set({ disabledAt: null })
      .where(eq(users.id, admin.id));
    expect(await recoveryRows()).toEqual([
      expect.objectContaining({ consumedAt: null, revokedAt: null }),
    ]);
  });

  it('sets the password once, signs out every browser and records no actor', async () => {
    const admin = await superAdmin();
    const code = await recoveryCode('1');
    const input = { token: code, email: admin.email, password: fresh };
    const results = await Promise.all([
      accounts.recover(input),
      accounts.recover(input),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await accounts.resolve(admin.session)).toBeNull();
    expect(
      await accounts.login({
        email: admin.email,
        password: fresh,
        address: null,
      }),
    ).not.toBeNull();
    const [audit] = await db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.operation, 'account.recovered'));
    expect(audit).toMatchObject({ actorUserId: null, targetId: admin.id });
  });

  it('refuses an expired code and a reset link in place of a code', async () => {
    const admin = await superAdmin();
    const code = await recoveryCode('1');
    expect(
      await accountsAt(at(2 * 60 * 60 * 1000)).recover({
        token: code,
        email: admin.email,
        password: fresh,
      }),
    ).toBe(false);
    const link = await accounts.issueToken({
      purpose: 'password-reset',
      email: admin.email,
    });
    expect(
      await accounts.recover({
        token: link,
        email: admin.email,
        password: fresh,
      }),
    ).toBe(false);
  });

  it('settles a reset racing a recovery and a version replacement without deadlock', async () => {
    const admin = await superAdmin();
    const code = await recoveryCode('1');
    const link = await accounts.issueToken({
      purpose: 'password-reset',
      email: admin.email,
    });
    const [recovered, , replaced] = await Promise.all([
      accounts.recover({ token: code, email: admin.email, password: fresh }),
      accounts.resetPassword({
        token: link,
        password: 'invented-reset-password',
      }),
      ensureRecoveryCode(db, { RECOVERY_VERSION: '2' }, start),
    ]);
    expect(replaced?.kind).toBe('issued');
    const [old] = (await recoveryRows()).filter(
      (row) => row.revokedAt !== null || row.consumedAt !== null,
    );
    expect(recovered ? old?.consumedAt : old?.revokedAt).not.toBeNull();
  });
});

describe('reset mail cooldown', () => {
  async function queue(
    email: string,
    time: Date,
    userId: string | null = null,
  ) {
    return db.transaction((tx) =>
      queueResetMail(tx, { email, userId, requestedBy: null, now: time }),
    );
  }

  async function finish(state: 'sent' | 'failed' | 'skipped', time: Date) {
    await db
      .update(accountMail)
      .set({ state, claimedAt: time, finishedAt: time });
  }

  it('coalesces concurrent requests into one open row', async () => {
    const results = await Promise.all([
      queue('Someone@Example.test', start),
      queue('someone@example.test', start),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await db.select().from(accountMail)).toEqual([
      expect.objectContaining({
        email: 'someone@example.test',
        state: 'pending',
      }),
    ]);
  });

  it.each(['sent', 'failed'] as const)(
    'waits five minutes after a %s attempt',
    async (state) => {
      await queue('someone@example.test', start);
      await finish(state, at(60_000));
      expect(await queue('someone@example.test', at(60_000 + 1))).toBe(false);
      expect(
        await queue(
          'someone@example.test',
          at(60_000 + RESET_MAIL_COOLDOWN_MS - 1),
        ),
      ).toBe(false);
      expect(
        await queue(
          'someone@example.test',
          at(60_000 + RESET_MAIL_COOLDOWN_MS),
        ),
      ).toBe(true);
    },
  );

  it('lets a skipped request through, but not a fresh copied link', async () => {
    await queue('someone@example.test', start);
    await finish('skipped', start);
    expect(await queue('someone@example.test', at(1))).toBe(true);
    await db.delete(accountMail);

    const target = await member();
    await db.transaction((tx) =>
      mintResetGrant(tx, { userId: target.id, actorUserId: null, now: start }),
    );
    expect(await queue(target.email, at(1), target.id)).toBe(false);
    expect(await queue(target.email, at(1))).toBe(true);
  });
});

describe('sign-in limits', () => {
  it('clears only the chosen identity', async () => {
    const limiter = createAccountLimiter({
      redis,
      namespace,
      now: () => start,
    });
    for (let i = 0; i < AUTH_RATE_IDENTITY_MAX; i += 1) {
      await limiter.reserve('login', 'locked@example.test', 'address-a');
      await limiter.reserve('login', 'other@example.test', 'address-b');
    }
    expect(await limiter.identityLimited('login', 'locked@example.test')).toBe(
      true,
    );
    await limiter.clearIdentity('login', 'locked@example.test');
    expect(await limiter.identityLimited('login', 'locked@example.test')).toBe(
      false,
    );
    expect(await limiter.identityLimited('login', 'other@example.test')).toBe(
      true,
    );
    expect(
      await redis.get(
        `${namespace}:login:${String(Math.floor(start.getTime() / 900_000))}:global`,
      ),
    ).toBe(String(2 * AUTH_RATE_IDENTITY_MAX));
  });

  it('clears the account sign-in limit after a reset', async () => {
    const admin = await superAdmin();
    const limiter = createAccountLimiter({
      redis,
      namespace,
      now: () => start,
    });
    for (let i = 0; i < AUTH_RATE_IDENTITY_MAX; i += 1)
      await limiter.reserve('login', admin.email, null);
    const link = await accounts.issueToken({
      purpose: 'password-reset',
      email: admin.email,
    });
    expect(await accounts.resetPassword({ token: link, password: fresh })).toBe(
      true,
    );
    expect(await limiter.identityLimited('login', admin.email)).toBe(false);
    expect(
      await db
        .select()
        .from(accountTokens)
        .where(
          and(
            eq(accountTokens.userId, admin.id),
            eq(accountTokens.purpose, 'password-reset'),
          ),
        ),
    ).toEqual([expect.objectContaining({ consumedAt: start })]);
  });
});

describe('cleanup after a committed password change', () => {
  function brokenRedis(): typeof redis {
    const failure = () => Promise.reject(new Error('invented redis failure'));
    return Object.assign(Object.create(redis) as typeof redis, {
      del: failure,
      eval: (script: string, keys: number, ...args: (string | number)[]) =>
        script.includes('DECR')
          ? failure()
          : redis.call('EVAL', script, keys, ...args),
    });
  }

  it.each(['reset', 'recover'] as const)(
    'keeps a %s successful when Redis cleanup fails',
    async (entry) => {
      const admin = await superAdmin();
      const lines: string[] = [];
      const broken = createAccounts(
        {
          db,
          redis: brokenRedis(),
          now: () => start,
          namespace,
          logger: createLogger({
            name: 'test',
            destination: { write: (line: string) => lines.push(line) },
          }),
        },
        passwords,
      );
      const token =
        entry === 'reset'
          ? await accounts.issueToken({
              purpose: 'password-reset',
              email: admin.email,
            })
          : await recoveryCode('1');
      const done =
        entry === 'reset'
          ? await broken.resetPassword({ token, password: fresh })
          : await broken.recover({
              token,
              email: admin.email,
              password: fresh,
            });
      expect(done).toBe(true);
      expect(await accounts.resolve(admin.session)).toBeNull();
      expect(
        await accounts.login({
          email: admin.email,
          password: fresh,
          address: null,
        }),
      ).not.toBeNull();
      expect(lines).toHaveLength(3);
      for (const secret of [token, fresh, admin.email, admin.id])
        expect(lines.join('')).not.toContain(secret);
    },
  );
});

describe('limiter windows', () => {
  it('keeps every key of one reservation in the same window', async () => {
    const edge = AUTH_RATE_WINDOW_SECONDS * 1000 * 1_000_000;
    const times = [edge - 1, edge, edge, edge];
    const limiter = createAccountLimiter({
      redis,
      namespace,
      now: () => new Date(times.shift() ?? edge),
    });
    const keys = await limiter.reserve('login', 'edge@example.test', 'edge-ip');
    expect(
      new Set(keys?.map((key) => /:login:(\d+):/.exec(key)?.[1])),
    ).toHaveLength(1);
  });
});
