import { randomBytes, randomUUID } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { accountDigest } from '../src/accounts/accountDigest.ts';
import { createAccounts } from '../src/accounts/createAccounts.ts';
import { ensureSetupCode } from '../src/accounts/ensureSetupCode.ts';
import { runSetupCheck } from '../src/accounts/runSetupCheck.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { SETTINGS_ROW_ID, SETUP_NOTICES } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { accountTokens, adminState, users } from '../src/db/schema.ts';
import { createLogger } from '../src/logger/createLogger.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testPasswordHasher } from '../src/testing/testPasswordHasher.ts';
import type { EnvSource } from '../src/types.ts';

const T0 = new Date('2026-10-23T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);
const redis = createRedis(loadConfig().REDIS_URL);
const namespace = `test:setup-code:${randomUUID()}`;
const password = 'invented-setup-password';

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;

const secret = () => randomBytes(32).toString('base64url');
const configured = (value: string, version?: string): EnvSource => ({
  SETUP_SECRET: value,
  ...(version === undefined ? {} : { SETUP_SECRET_VERSION: version }),
});
const ensure = (env: EnvSource = {}, hours = 0) =>
  ensureSetupCode(db, env, at(hours));

const claim = (token: string, hours = 1) =>
  createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    now: () => at(hours),
    namespace,
  }).bootstrap({
    token,
    email: `owner-${randomUUID()}@example.test`,
    password,
  });

async function stored() {
  const [state] = await db
    .select()
    .from(adminState)
    .where(eq(adminState.id, SETTINGS_ROW_ID));
  const tokens = await db.select().from(accountTokens);
  return { state, tokens };
}

async function issuedCode(env: EnvSource = {}, hours = 0) {
  const notice = await ensure(env, hours);
  if (notice?.kind !== 'issued' || notice.code === null)
    throw new Error('No code issued');
  return notice;
}

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
});

beforeEach(async () => {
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

describe('generated setup codes', () => {
  it('issues one 24-hour code, keeps it on restart without extending it, and lets it claim', async () => {
    const issued = await issuedCode();
    expect(issued.expiresAt).toEqual(at(24));

    expect(await ensure({}, 2)).toMatchObject({
      kind: 'live',
      code: null,
      issuedAt: T0,
      expiresAt: at(24),
    });
    expect((await stored()).tokens).toHaveLength(1);

    expect(await claim(issued.code ?? '')).toBe(true);
    expect((await stored()).state?.bootstrapCompletedAt).not.toBeNull();
  });

  it('replaces an expired code at a later start and refuses the old one', async () => {
    const first = await issuedCode();
    const second = await issuedCode({}, 25);

    expect(second.code).not.toBe(first.code);
    expect(await claim(first.code ?? '', 26)).toBe(false);
    expect(await claim(second.code ?? '', 26)).toBe(true);
  });

  it('issues exactly one code when two processes start together', async () => {
    const results = await Promise.all([ensure(), ensure()]);

    expect(results.map((notice) => notice?.kind).sort()).toEqual([
      'issued',
      'live',
    ]);
    expect((await stored()).tokens).toHaveLength(1);
  });

  it('keeps a live command-line claim on an ordinary start', async () => {
    const accounts = createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now: () => T0,
      namespace,
    });
    const link = await accounts.issueToken({ purpose: 'bootstrap' });

    expect(await ensure()).toMatchObject({ kind: 'live' });
    expect(await claim(link ?? '', 0)).toBe(true);
  });

  it('never reopens a completed setup, and only names leftover keys', async () => {
    const issued = await issuedCode();
    await claim(issued.code ?? '');
    await db.delete(users);

    expect(await ensure({}, 30)).toBeNull();
    expect(await ensure(configured(secret()), 30)).toMatchObject({
      kind: 'complete',
      keys: ['SETUP_SECRET'],
      code: null,
    });
    expect((await stored()).tokens).toHaveLength(1);
  });

  it('treats blank settings as unset', async () => {
    expect(
      await ensure({ SETUP_SECRET: '', SETUP_SECRET_VERSION: '' }),
    ).toMatchObject({ kind: 'issued' });
  });

  it('accepts a code with surrounding spaces, never interior changes', async () => {
    const issued = await issuedCode();

    expect(await claim(`  ${issued.code ?? ''}  `)).toBe(true);
  });
});

describe('configured setup secrets', () => {
  it('stores only the digest of a first configured secret and lets it claim, hyphens and underscores intact', async () => {
    const value = `a-_${secret().slice(3)}`;

    expect(await ensure(configured(value))).toMatchObject({
      kind: 'waiting',
      code: null,
      expiresAt: at(24),
    });
    const { state, tokens } = await stored();
    expect(state).toMatchObject({
      setupSecretVersion: 1,
      setupSecretDigest: accountDigest(value),
    });
    expect(tokens.map((row) => row.tokenDigest)).toEqual([
      accountDigest(value),
    ]);
    expect(JSON.stringify(tokens)).not.toContain(value);

    expect(await claim(value)).toBe(true);
  });

  it('defers a configured secret behind a live code, then inserts it after that code expires', async () => {
    const issued = await issuedCode();
    const value = secret();

    expect(await ensure(configured(value), 1)).toMatchObject({
      kind: 'deferred',
      expiresAt: issued.expiresAt,
    });
    expect(await claim(value, 2)).toBe(false);

    expect(await ensure(configured(value), 25)).toMatchObject({
      kind: 'waiting',
      expiresAt: at(49),
    });
    expect(await claim(issued.code ?? '', 26)).toBe(false);
    expect(await claim(value, 26)).toBe(true);
  });

  it('releases an expired command-line claim before inserting a configured secret', async () => {
    const accounts = createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now: () => T0,
      namespace,
    });
    const link = await accounts.issueToken({ purpose: 'bootstrap' });
    if (link === null) throw new Error('No command-line claim issued');
    const [leftover] = (await stored()).tokens;
    expect(leftover).toMatchObject({
      tokenDigest: accountDigest(link),
      consumedAt: null,
      revokedAt: null,
    });
    expect(leftover?.expiresAt.getTime()).toBeLessThanOrEqual(at(2).getTime());
    const value = secret();

    expect(await ensure(configured(value), 2)).toMatchObject({
      kind: 'waiting',
    });
    const after = (await stored()).tokens;
    expect(
      after.find((row) => row.tokenDigest === accountDigest(link)),
    ).toMatchObject({ revokedAt: at(2), consumedAt: null });
    expect(await claim(value, 3)).toBe(true);
  });

  it('reports each state of an unchanged configured secret', async () => {
    const value = secret();
    await ensure(configured(value));

    expect(await ensure(configured(value), 2)).toMatchObject({
      kind: 'waiting',
      expiresAt: at(24),
    });
    expect(await ensure(configured(value), 30)).toMatchObject({
      kind: 'expired',
    });

    await db
      .update(accountTokens)
      .set({ revokedAt: at(1) })
      .where(eq(accountTokens.tokenDigest, accountDigest(value)));
    expect(await ensure(configured(value), 2)).toMatchObject({ kind: 'used' });
  });

  it('never falls back to a logged code once configured', async () => {
    await ensure(configured(secret()));

    expect(await ensure({}, 30)).toMatchObject({ kind: 'missing' });
    expect((await stored()).tokens).toHaveLength(1);
  });

  it('refuses an older version and a changed secret at the same version', async () => {
    const value = secret();
    await ensure(configured(value, '2'));

    expect(await ensure(configured(secret(), '1'), 1)).toMatchObject({
      kind: 'stale',
    });
    expect(await ensure(configured(secret(), '2'), 1)).toMatchObject({
      kind: 'conflict',
    });
    expect((await stored()).state?.setupSecretVersion).toBe(2);
  });

  it('rotates to a higher version with a fresh secret and revokes earlier claims', async () => {
    const first = secret();
    const second = secret();
    await ensure(configured(first, '1'));

    expect(await ensure(configured(second, '2'), 1)).toMatchObject({
      kind: 'waiting',
      expiresAt: at(25),
    });
    expect(await claim(first, 2)).toBe(false);
    expect(await claim(second, 2)).toBe(true);
  });

  it('applies either start order of old and new replicas to the newest version', async () => {
    const older = configured(secret(), '1');
    const newer = configured(secret(), '2');

    await ensure(older);
    await ensure(newer, 1);
    expect(await ensure(older, 2)).toMatchObject({ kind: 'stale' });

    await db.delete(accountTokens);
    await db.delete(adminState);
    await ensure(newer);
    expect(await ensure(older, 1)).toMatchObject({ kind: 'stale' });
    expect((await stored()).state?.setupSecretVersion).toBe(2);
  });

  it('refuses a secret used before, at any version', async () => {
    const issued = await issuedCode();

    expect(await ensure(configured(issued.code ?? ''), 1)).toMatchObject({
      kind: 'reused',
    });

    const value = secret();
    await db.delete(accountTokens);
    await ensure(configured(value, '1'), 30);
    expect(await ensure(configured(value, '2'), 31)).toMatchObject({
      kind: 'reused',
    });
  });

  it.each([
    { label: 'too short', value: 'short' },
    { label: 'too long', value: `${secret()}x` },
    { label: 'not base64url', value: `${secret().slice(1)}+` },
  ])('refuses a $label secret with no writes', async ({ value }) => {
    expect(await ensure(configured(value))).toMatchObject({
      kind: 'invalidSecret',
    });
    const { state, tokens } = await stored();
    expect(tokens).toEqual([]);
    expect(state?.setupSecretVersion ?? null).toBeNull();
  });

  it.each(['0', '-1', '1.5', 'one', '2147483648'])(
    'refuses version %s with no writes',
    async (version) => {
      expect(await ensure(configured(secret(), version))).toMatchObject({
        kind: 'invalidVersion',
      });
      expect((await stored()).tokens).toEqual([]);
    },
  );

  it('accepts the largest version', async () => {
    expect(await ensure(configured(secret(), '2147483647'))).toMatchObject({
      kind: 'waiting',
    });
  });
});

describe('runSetupCheck', () => {
  function capture() {
    const lines: Record<string, unknown>[] = [];
    const logger = createLogger({
      name: 'test',
      destination: {
        write(line: string) {
          lines.push(JSON.parse(line) as Record<string, unknown>);
        },
      },
    });
    return { lines, logger };
  }

  it('logs the code once, after it is saved', async () => {
    const { lines, logger } = capture();
    await runSetupCheck(db, {}, logger, T0);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      msg: SETUP_NOTICES.issued,
      setupPage: '/bootstrap',
    });
    const [token] = (await stored()).tokens;
    expect(token?.tokenDigest).toBe(accountDigest(String(lines[0]?.setupCode)));
  });

  it('logs no code when saving fails', async () => {
    const { lines, logger } = capture();
    await db.execute(
      sql.raw(
        "create function reject_setup_code() returns trigger language plpgsql as $$ begin raise exception 'invented-setup-failure'; end $$",
      ),
    );
    await db.execute(
      sql`create trigger reject_setup_code before insert on account_tokens for each row execute function reject_setup_code()`,
    );
    try {
      await runSetupCheck(db, {}, logger, T0);
    } finally {
      await db.execute(sql`drop trigger reject_setup_code on account_tokens`);
      await db.execute(sql`drop function reject_setup_code()`);
    }

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ msg: SETUP_NOTICES.failed });
    expect(JSON.stringify(lines)).not.toMatch(
      /setupCode|invented-setup-failure/,
    );
    expect((await stored()).tokens).toEqual([]);
  });

  it('reports an unmigrated database without treating other errors that way', async () => {
    const empty = await createTestDatabase();
    const unmigrated = createDb(empty.url);
    const { lines, logger } = capture();
    try {
      await runSetupCheck(unmigrated, {}, logger, T0);
    } finally {
      await unmigrated.$client.end();
      await empty.drop();
    }

    expect(lines).toEqual([
      expect.objectContaining({ msg: SETUP_NOTICES.notMigrated }),
    ]);
  });

  it('never logs a configured secret', async () => {
    const value = secret();
    const { lines, logger } = capture();
    await runSetupCheck(db, configured(value), logger, T0);
    await runSetupCheck(db, configured('short'), logger, at(1));

    expect(lines.map((line) => line.msg)).toEqual([
      SETUP_NOTICES.waiting,
      SETUP_NOTICES.invalidSecret,
    ]);
    expect(JSON.stringify(lines)).not.toContain(value);
    expect(JSON.stringify(lines)).not.toContain('short');
  });
});
