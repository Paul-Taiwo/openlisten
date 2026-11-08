import { randomBytes, randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createAccountAdmin } from '../src/accounts/createAccountAdmin.ts';
import { createAccountLimiter } from '../src/accounts/createAccountLimiter.ts';
import {
  ADMIN_SECRETS_CONTEXT,
  AUTH_RATE_GLOBAL_MAX,
  AUTH_RATE_IDENTITY_MAX,
  SETTINGS_ROW_ID,
} from '../src/constants.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  accountMail,
  accountTokens,
  adminSettings,
  securityEvents,
  users,
} from '../src/db/schema.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
const redis = createRedis(loadConfig().REDIS_URL);
const namespace = `test:account-admin:${randomUUID()}`;
const now = new Date('2026-10-28T12:00:00Z');
const key = randomBytes(32).toString('base64');
const appUrl = 'https://openlisten.example';
let admin: ReturnType<typeof createAccountAdmin>;

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  admin = createAccountAdmin({ db, redis, namespace, now: () => now });
});

beforeEach(async () => {
  await db.delete(accountMail);
  await db.delete(securityEvents);
  await db.delete(accountTokens);
  await db.delete(users);
  await email(null);
});

afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

async function email(settings: object | null, secrets: string | null = null) {
  await db.delete(adminSettings);
  await db.insert(adminSettings).values({
    id: SETTINGS_ROW_ID,
    value: JSON.stringify(settings === null ? {} : { email: settings }),
    secrets,
    revision: 1,
    updatedAt: now,
  });
}

async function person(superAdmin = false) {
  const [user] = await db
    .insert(users)
    .values({
      email: `person-${randomUUID()}@example.test`,
      passwordHash: 'invented-hash',
      superAdmin,
      passwordChangedAt: now,
    })
    .returning();
  if (user === undefined) throw new Error('User missing');
  return user;
}

const as = (actorId: string | null) => () => Promise.resolve(actorId);

async function audits() {
  return (await db.select().from(securityEvents)).map((row) => [
    row.operation,
    row.actorUserId,
    row.targetId,
  ]);
}

describe('admin reset', () => {
  it('shows a one-time link when system email is not set up, and audits the admin', async () => {
    const actor = await person(true);
    const target = await person(true);
    const outcome = await admin.reset({
      targetId: target.id,
      key,
      appUrl,
      authorize: as(actor.id),
    });
    expect(outcome.status).toBe('link');
    expect('link' in outcome ? outcome.link : '').toMatch(
      /^https:\/\/openlisten\.example\/reset#token=/,
    );
    expect(await audits()).toEqual([
      ['account.reset-issued', actor.id, target.id],
    ]);
    expect(await db.select().from(accountMail)).toEqual([]);
  });

  it('queues an email instead and never shows a link when system email works', async () => {
    await email({ host: 'smtp.example.test', port: 587, from: 'a@x.test' });
    const actor = await person(true);
    const target = await person();
    expect(
      await admin.reset({
        targetId: target.id,
        key,
        appUrl,
        authorize: as(actor.id),
      }),
    ).toEqual({ status: 'sent' });
    expect(await db.select().from(accountMail)).toEqual([
      expect.objectContaining({
        email: target.email,
        userId: target.id,
        requestedBy: actor.id,
        state: 'pending',
      }),
    ]);
    expect(await db.select().from(accountTokens)).toEqual([]);
    expect(await audits()).toEqual([
      ['account.reset-requested', actor.id, target.id],
    ]);
  });

  it('refuses when system email is set up but its password cannot be read', async () => {
    await email(
      { host: 'smtp.example.test', port: 587, user: 'u', from: 'a@x.test' },
      encryptBound(
        JSON.stringify({ emailPassword: 'pw' }),
        randomBytes(32).toString('base64'),
        ADMIN_SECRETS_CONTEXT,
      ),
    );
    const actor = await person(true);
    const target = await person();
    expect(
      await admin.reset({
        targetId: target.id,
        key,
        appUrl,
        authorize: as(actor.id),
      }),
    ).toEqual({ status: 'email-broken' });
    expect(await db.select().from(accountTokens)).toEqual([]);
  });

  it('refuses a stale step-up, a self reset, a disabled or missing target, and a second link within 5 minutes', async () => {
    const actor = await person(true);
    const target = await person();
    const request = { targetId: target.id, key, appUrl };
    expect(await admin.reset({ ...request, authorize: as(null) })).toEqual({
      status: 'password',
    });
    expect(
      await admin.reset({
        targetId: actor.id,
        key,
        appUrl,
        authorize: as(actor.id),
      }),
    ).toEqual({ status: 'self' });
    expect(
      await admin.reset({
        targetId: randomUUID(),
        key,
        appUrl,
        authorize: as(actor.id),
      }),
    ).toEqual({ status: 'missing' });
    expect(
      (await admin.reset({ ...request, authorize: as(actor.id) })).status,
    ).toBe('link');
    expect(await admin.reset({ ...request, authorize: as(actor.id) })).toEqual({
      status: 'cooldown',
    });
    await db
      .update(users)
      .set({ disabledAt: now })
      .where(eq(users.id, target.id));
    expect(await admin.reset({ ...request, authorize: as(actor.id) })).toEqual({
      status: 'missing',
    });
    expect(await db.select().from(accountTokens)).toHaveLength(1);
  });
});

describe('admin unlock', () => {
  it('audits the request and clears only that account’s identity limits', async () => {
    const actor = await person(true);
    const target = await person();
    const limiter = createAccountLimiter({ redis, namespace, now: () => now });
    for (let i = 0; i < AUTH_RATE_IDENTITY_MAX; i += 1) {
      await limiter.reserve('login', target.email, 'address-a');
      await limiter.reserve('login', actor.email, 'address-b');
    }
    expect(await admin.signInStatus(target)).toMatchObject({
      status: 'limited',
    });
    expect(
      await admin.unlock({ targetId: target.id, authorize: as(actor.id) }),
    ).toBe('ok');
    expect((await admin.signInStatus(target)).status).toBe('clear');
    expect((await admin.signInStatus(actor)).status).toBe('limited');
    expect(await audits()).toEqual([
      ['account.unlock-requested', actor.id, target.id],
    ]);
  });

  it('clears the shared ceiling for every limited operation', async () => {
    const actor = await person(true);
    const target = await person();
    const limiter = createAccountLimiter({ redis, namespace, now: () => now });
    const operations = ['login', 'reset-request', 'invite-accept'] as const;
    for (const operation of operations)
      for (let i = 0; i < AUTH_RATE_GLOBAL_MAX; i += 1)
        await limiter.reserve(operation, `invented-${String(i)}`, null);
    for (const operation of operations)
      expect(await limiter.reserve(operation, 'invented-0', null)).toBeNull();
    expect(
      await admin.unlock({ targetId: target.id, authorize: as(actor.id) }),
    ).toBe('ok');
    for (const operation of operations)
      expect(
        await limiter.reserve(operation, 'invented-0', null),
      ).not.toBeNull();
  });

  it('refuses a stale step-up without auditing or clearing', async () => {
    const target = await person();
    expect(
      await admin.unlock({ targetId: target.id, authorize: as(null) }),
    ).toBe('password');
    expect(await audits()).toEqual([]);
  });

  it('reports a Redis failure after the audit commits', async () => {
    const actor = await person(true);
    const target = await person();
    const broken = createAccountAdmin({
      db,
      redis: Object.assign(Object.create(redis) as typeof redis, {
        del: () => Promise.reject(new Error('invented redis failure')),
        get: () => Promise.reject(new Error('invented redis failure')),
      }),
      namespace,
      now: () => now,
    });
    expect(
      await broken.unlock({ targetId: target.id, authorize: as(actor.id) }),
    ).toBe('failed');
    expect(await audits()).toHaveLength(1);
    expect((await broken.signInStatus(target)).status).toBe('unavailable');
  });
});
