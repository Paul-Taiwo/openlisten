import { randomBytes, randomUUID } from 'node:crypto';

import { eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { accountLinkUrl } from '../src/accounts/accountLinkUrl.ts';
import { createAccounts } from '../src/accounts/createAccounts.ts';
import { mintResetGrant } from '../src/accounts/mintResetGrant.ts';
import { pruneResetMail } from '../src/accounts/pruneResetMail.ts';
import { lockRecipient } from '../src/accounts/lockRecipient.ts';
import { queueResetMail } from '../src/accounts/queueResetMail.ts';
import { runResetMail } from '../src/accounts/runResetMail.ts';
import {
  ADMIN_SECRETS_CONTEXT,
  RESET_MAIL_RETENTION_MS,
  RESET_MAIL_STALE_MS,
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
import { createLogger } from '../src/logger/createLogger.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { readSystemEmail } from '../src/settings/readSystemEmail.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testPasswordHasher } from '../src/testing/testPasswordHasher.ts';
import type { DbTransaction, ResetMail } from '../src/types.ts';

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
const redis = createRedis(loadConfig().REDIS_URL);
const namespace = `test:reset-mail:${randomUUID()}`;
const start = new Date('2026-10-28T12:00:00Z');
const appUrl = 'https://openlisten.example';
const key = randomBytes(32).toString('base64');
const logger = createLogger({ name: 'test', level: 'silent' });

function at(ms: number) {
  return new Date(start.getTime() + ms);
}

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
});

beforeEach(async () => {
  await db.delete(accountMail);
  await db.delete(securityEvents);
  await db.delete(accountTokens);
  await db.delete(users);
  await db.delete(adminSettings);
  await setEmail({ host: 'smtp.example.test', port: 587, from: 'a@x.test' });
});

afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

async function setEmail(email: object | null, secrets: string | null = null) {
  await db.delete(adminSettings);
  await db.insert(adminSettings).values({
    id: SETTINGS_ROW_ID,
    value: JSON.stringify(email === null ? {} : { email }),
    secrets,
    revision: 1,
    updatedAt: start,
  });
}

async function person(email = `person-${randomUUID()}@example.test`) {
  const [user] = await db
    .insert(users)
    .values({
      email,
      passwordHash: 'invented-hash',
      passwordChangedAt: at(-60_000),
    })
    .returning();
  if (user === undefined) throw new Error('User missing');
  return user;
}

async function request(email: string, time = start) {
  return db.transaction((tx) =>
    queueResetMail(tx, { email, userId: null, requestedBy: null, now: time }),
  );
}

function pass(
  time: Date | (() => Date),
  send = (): Promise<void> => Promise.resolve(),
) {
  const sent: ResetMail[] = [];
  const run = runResetMail({
    db,
    key,
    appUrl,
    logger,
    now: typeof time === 'function' ? time : () => time,
    send: async (smtp, mail) => {
      sent.push(mail);
      await send();
    },
  });
  return { sent, run };
}

async function states() {
  return (await db.select().from(accountMail)).map((row) => row.state);
}

async function operations() {
  return (await db.select().from(securityEvents)).map((row) => row.operation);
}

function hold(email: string, work: (tx: DbTransaction) => Promise<unknown>) {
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
  const done = db.transaction(async (tx) => {
    await lockRecipient(tx, email);
    locked();
    await released;
    await work(tx);
  });
  return {
    ready,
    done,
    release: () => {
      release();
    },
  };
}

async function untilWaiting() {
  for (let poll = 0; poll < 100; poll += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`,
    );
    if (row !== undefined && row.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('the worker never waited on the held lock');
}

describe('reset mail pass', () => {
  it('sends one working link to an enabled account and audits issue and send', async () => {
    const user = await person();
    await request(user.email.toUpperCase());
    const { sent, run } = pass(at(1000));
    await run;
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(user.email);
    expect(sent[0]?.link).toMatch(
      /^https:\/\/openlisten\.example\/reset#token=/,
    );
    expect(await states()).toEqual(['sent']);
    expect(await operations()).toEqual([
      'account.reset-issued',
      'account.reset-sent',
    ]);
    const token = new URLSearchParams(
      new URL(sent[0]?.link ?? '').hash.slice(1),
    ).get('token');
    const accounts = createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now: () => at(2000),
      namespace,
    });
    expect(
      await accounts.resetPassword({
        token,
        password: 'invented-new-password',
      }),
    ).toBe(true);
  });

  it.each([
    {
      name: 'an unknown address',
      setup: () => Promise.resolve('nobody@example.test'),
    },
    {
      name: 'a disabled account',
      setup: async () => {
        const user = await person();
        await db
          .update(users)
          .set({ disabledAt: start })
          .where(eq(users.id, user.id));
        return user.email;
      },
    },
    {
      name: 'a password changed at the same moment',
      setup: async () => {
        const user = await person();
        await db
          .update(users)
          .set({ passwordChangedAt: start })
          .where(eq(users.id, user.id));
        return user.email;
      },
    },
    {
      name: 'a newer copied link',
      setup: async () => {
        const user = await person();
        await db.transaction((tx) =>
          mintResetGrant(tx, {
            userId: user.id,
            actorUserId: null,
            now: at(1),
          }),
        );
        await db.delete(securityEvents);
        return user.email;
      },
    },
    {
      name: 'system email turned off',
      setup: async () => {
        await setEmail(null);
        return (await person()).email;
      },
    },
    {
      name: 'an unreadable email password',
      setup: async () => {
        await setEmail(
          { host: 'smtp.example.test', port: 587, user: 'u', from: 'a@x.test' },
          encryptBound(
            JSON.stringify({ emailPassword: 'pw' }),
            randomBytes(32).toString('base64'),
            ADMIN_SECRETS_CONTEXT,
          ),
        );
        return (await person()).email;
      },
    },
  ])('skips $name without minting or sending', async ({ setup }) => {
    await request(await setup());
    const { sent, run } = pass(at(1000));
    await run;
    expect(sent).toEqual([]);
    expect(await states()).toEqual(['skipped']);
    expect(await operations()).toEqual([]);
  });

  it('skips a request older than an hour', async () => {
    await request((await person()).email);
    const { sent, run } = pass(at(60 * 60 * 1000));
    await run;
    expect(sent).toEqual([]);
    expect(await states()).toEqual(['skipped']);
  });

  it('records an unconfirmed send as failed and never retries it', async () => {
    await request((await person()).email);
    const first = pass(at(1000), () =>
      Promise.reject(new Error('invented smtp failure')),
    );
    await first.run;
    expect(await states()).toEqual(['failed']);
    expect(await operations()).toEqual([
      'account.reset-issued',
      'account.reset-send-failed',
    ]);
    const second = pass(at(2000));
    await second.run;
    expect(second.sent).toEqual([]);
  });

  it('fails a stale claim without sending, and a late worker cannot mint for it', async () => {
    const user = await person();
    await request(user.email);
    await db.update(accountMail).set({ state: 'sending', claimedAt: start });
    const { sent, run } = pass(at(RESET_MAIL_STALE_MS + 1));
    await run;
    expect(sent).toEqual([]);
    expect(await states()).toEqual(['failed']);
    expect(
      await db
        .select()
        .from(accountTokens)
        .where(eq(accountTokens.userId, user.id)),
    ).toEqual([]);
  });

  it('skips a claim whose dispatch window closed while it waited', async () => {
    await request((await person()).email);
    const times = [at(1000), at(1000), at(1000)];
    const { sent, run } = pass(() => times.shift() ?? at(RESET_MAIL_STALE_MS));
    await run;
    expect(sent).toEqual([]);
    expect(await states()).toEqual(['skipped']);
  });

  it('sends once when two workers run together', async () => {
    await request((await person()).email);
    const one = pass(at(1000));
    const two = pass(at(1000));
    await Promise.all([one.run, two.run]);
    expect(one.sent.length + two.sent.length).toBe(1);
  });

  it('prunes finished rows after a day and keeps open ones', async () => {
    await request((await person()).email);
    await request((await person()).email);
    const [first] = await db.select().from(accountMail);
    await db
      .update(accountMail)
      .set({ state: 'sent', claimedAt: start, finishedAt: start })
      .where(eq(accountMail.id, first?.id ?? ''));
    await pruneResetMail(db, at(RESET_MAIL_RETENTION_MS + 1));
    expect(await states()).toEqual(['pending']);
  });
});

describe('system email and links', () => {
  it('reads a saved password only with the right key', async () => {
    await setEmail(
      { host: 'smtp.example.test', port: 587, user: 'u', from: 'a@x.test' },
      encryptBound(
        JSON.stringify({ emailPassword: 'invented-pw' }),
        key,
        ADMIN_SECRETS_CONTEXT,
      ),
    );
    expect(await readSystemEmail(db, key)).toMatchObject({
      status: 'ok',
      password: 'invented-pw',
    });
    expect((await readSystemEmail(db, undefined)).status).toBe('unusable');
  });

  it.each([
    [
      'https://openlisten.example',
      'https://openlisten.example/reset#token=abc',
    ],
    ['http://localhost:3100', 'http://localhost:3100/reset#token=abc'],
    ['http://127.0.0.1:3100/app', 'http://127.0.0.1:3100/reset#token=abc'],
  ])('builds a link on %s', (appUrl, link) => {
    expect(accountLinkUrl(appUrl, '/reset', 'abc')).toBe(link);
  });

  it.each([
    'http://openlisten.example:3100',
    'http://localhost',
    'ftp://localhost:2121',
    'https://user:secret@openlisten.example',
  ])('refuses a link on %s', (appUrl) => {
    expect(() => accountLinkUrl(appUrl, '/reset', 'abc')).toThrow();
  });
});

describe('reset mail races', () => {
  async function whileHeld(
    email: string,
    work: (tx: DbTransaction) => Promise<unknown>,
    body: (start: (run: Promise<void>) => void) => Promise<void>,
  ) {
    const holder = hold(email, work);
    const started: Promise<void>[] = [];
    let settled: PromiseSettledResult<unknown>[] = [];
    try {
      await holder.ready;
      await body((run) => {
        started.push(run);
      });
    } finally {
      holder.release();
      settled = await Promise.allSettled([holder.done, ...started]);
    }
    const failed = settled.find((result) => result.status === 'rejected');
    if (failed !== undefined) throw failed.reason;
  }

  it('does nothing when its claim goes stale while it waits for the recipient', async () => {
    const user = await person();
    await request(user.email);
    const sent: ResetMail[] = [];
    await whileHeld(
      user.email,
      () => Promise.resolve(),
      async (start) => {
        const first = pass(at(1000));
        start(first.run.then(() => void sent.push(...first.sent)));
        await untilWaiting();
        const second = pass(at(RESET_MAIL_STALE_MS + 2000));
        start(second.run);
        await second.run;
        expect(await states()).toEqual(['failed']);
      },
    );
    expect(sent).toEqual([]);
    expect(await states()).toEqual(['failed']);
    expect(await operations()).toEqual([]);
    expect(
      await db
        .select()
        .from(accountTokens)
        .where(eq(accountTokens.userId, user.id)),
    ).toEqual([]);
  });

  it.each([
    {
      name: 'a password change',
      work: (tx: DbTransaction, userId: string) =>
        tx
          .update(users)
          .set({ passwordChangedAt: at(500) })
          .where(eq(users.id, userId)),
    },
    {
      name: 'a copied link',
      work: (tx: DbTransaction, userId: string) =>
        mintResetGrant(tx, { userId, actorUserId: null, now: at(500) }),
    },
  ])(
    'rechecks after $name wins the recipient lock, and keeps the winner',
    async ({ work }) => {
      const user = await person();
      await request(user.email);
      const sent: ResetMail[] = [];
      await whileHeld(
        user.email,
        (tx) => work(tx, user.id),
        async (start) => {
          const worker = pass(at(1000));
          start(worker.run.then(() => void sent.push(...worker.sent)));
          await untilWaiting();
        },
      );
      expect(sent).toEqual([]);
      expect(await states()).toEqual(['skipped']);
      const live = await db
        .select()
        .from(accountTokens)
        .where(isNull(accountTokens.revokedAt));
      expect(live.length).toBe((await db.select().from(accountTokens)).length);
    },
  );
});
