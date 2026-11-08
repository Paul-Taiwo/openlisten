import { randomUUID, randomBytes } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  accountMail,
  users,
  adminState,
  accountTokens,
  sessions,
  mcpTokens,
  memberships,
} from '../src/db/schema.ts';
import { authorizeWorkspace } from '../src/accounts/authorizeWorkspace.ts';
import {
  AUTH_RATE_GLOBAL_MAX,
  DEFAULT_WORKSPACE_ID,
} from '../src/constants.ts';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../src/db/schema.ts';
import type { McpPrincipal } from '../src/types.ts';
import { writeSettings } from '../src/settings/writeSettings.ts';
import { createAccountLimiter } from '../src/accounts/createAccountLimiter.ts';
import { createAccounts } from '../src/accounts/createAccounts.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testPasswordHasher } from '../src/testing/testPasswordHasher.ts';
import { testEnv } from '../src/testing/testEnv.ts';

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
const redis = createRedis(loadConfig().REDIS_URL);
const now = () => new Date('2026-10-15T12:00:00Z');
const namespace = `test:accounts:${randomUUID()}`;
const FLOOD_TIMEOUT_MS = 30_000;
let accounts: ReturnType<typeof createAccounts>;

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await initializeSettings(db);
  accounts = createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    now,
    namespace,
  });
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

async function owner() {
  const token = await accounts.issueToken({ purpose: 'bootstrap' });
  const email = `owner-${randomUUID()}@example.test`;
  const password = 'invented-owner-password';
  expect(await accounts.bootstrap({ token, email, password })).toBe(true);
  const signed = await accounts.login({
    email,
    password,
    address: 'test-address',
  });
  if (signed === null) throw new Error('Login failed');
  return { ...signed, email, password };
}

describe('account lifecycle', () => {
  it('never accepts legacy cookies, and sees disabling and expiration immediately', async () => {
    const user = await owner();
    expect(await accounts.resolve('signed.jwt.cookie')).toBeNull();
    const actor = await accounts.resolve(user.token);
    if (actor === null) throw new Error('Session missing');
    await db
      .update(users)
      .set({ disabledAt: now() })
      .where(eq(users.id, actor.userId));
    expect(await accounts.resolve(user.token)).toBeNull();
    await db
      .update(users)
      .set({ disabledAt: null })
      .where(eq(users.id, actor.userId));
    const future = createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now: () => new Date('2026-10-23T12:00:00Z'),
      namespace,
    });
    expect(await future.resolve(user.token)).toBeNull();
  });

  it('keeps session tokens out of persisted records', async () => {
    const user = await owner();
    const stored = await db.select().from(sessions);
    expect(JSON.stringify(stored)).not.toContain(user.token);
    expect(stored[0]?.tokenDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it('consumes a claim once under concurrent submissions and expires old claims', async () => {
    const token = await accounts.issueToken({ purpose: 'bootstrap' });
    const future = createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now: () => new Date('2026-10-16T12:00:00Z'),
      namespace,
    });
    const input = {
      token,
      email: 'concurrent@example.test',
      password: 'invented-owner-password',
    };
    expect(await future.bootstrap(input)).toBe(false);
    const results = await Promise.all([
      accounts.bootstrap(input),
      accounts.bootstrap(input),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const [user] = await db.select().from(users);
    if (user === undefined) throw new Error('User missing');
    await db
      .update(users)
      .set({ disabledAt: now(), superAdmin: false })
      .where(eq(users.id, user.id));
    expect(await accounts.issueToken({ purpose: 'bootstrap' })).toBeNull();
  });

  it('replaces old reset tokens, rejects claim tokens for reset, and expires reset tokens', async () => {
    const user = await owner();
    const first = await accounts.issueToken({
      purpose: 'password-reset',
      email: user.email,
    });
    const second = await accounts.issueToken({
      purpose: 'password-reset',
      email: user.email,
    });
    expect(
      await accounts.resetPassword({
        token: first,
        password: 'invented-new-password',
      }),
    ).toBe(false);
    const future = createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now: () => new Date('2026-10-16T12:00:00Z'),
      namespace,
    });
    expect(
      await future.resetPassword({
        token: second,
        password: 'invented-new-password',
      }),
    ).toBe(false);
    expect(
      await accounts.resetPassword({
        token: second,
        password: 'invented-new-password',
      }),
    ).toBe(true);
  });

  it('limits wrong-password attempts by normalized identity across addresses', async () => {
    const user = await owner();
    for (let index = 0; index < 10; index += 1) {
      expect(
        await accounts.login({
          email: user.email.toUpperCase(),
          password: 'wrong-password',
          address: `address-${String(index)}`,
        }),
      ).toBeNull();
    }
    expect(
      await accounts.login({
        email: user.email,
        password: user.password,
        address: 'new-address',
      }),
    ).toBeNull();
    const later = createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now,
      namespace: `${namespace}:isolated`,
    });
    expect(
      await later.login({
        email: user.email,
        password: user.password,
        address: null,
      }),
    ).not.toBeNull();
  });

  it('checks the acting password and signs out every browser', async () => {
    const user = await owner();
    expect(await accounts.confirmPassword(user.token, 'wrong-password')).toBe(
      false,
    );
    expect(await accounts.confirmPassword(user.token, user.password)).toBe(
      true,
    );
    const second = await accounts.login({
      email: user.email,
      password: user.password,
      address: null,
    });
    expect(await accounts.logoutEverywhere(user.token)).toBe(true);
    expect(await accounts.resolve(user.token)).toBeNull();
    expect(await accounts.resolve(second?.token ?? '')).toBeNull();
  });

  it('intersects live MCP token scopes with current membership without super admin powers', async () => {
    const user = await owner();
    const actor = await accounts.resolve(user.token);
    if (actor === null) throw new Error('Session missing');
    const [token] = await db
      .insert(mcpTokens)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        createdBy: actor.userId,
        name: 'Test token',
        tokenDigest: randomUUID(),
        scopes: ['read'],
        expiresAt: new Date('2026-10-16T12:00:00Z'),
      })
      .returning({ id: mcpTokens.id });
    if (token === undefined) throw new Error('Token missing');
    const principal: McpPrincipal = {
      kind: 'mcp',
      userId: actor.userId,
      tokenId: token.id,
      workspaceId: DEFAULT_WORKSPACE_ID,
      scopes: ['read', 'triage'],
    };
    expect(
      await authorizeWorkspace(
        db,
        principal,
        DEFAULT_WORKSPACE_ID,
        'read',
        now(),
      ),
    ).not.toBeNull();
    expect(
      await authorizeWorkspace(
        db,
        principal,
        DEFAULT_WORKSPACE_ID,
        'triage',
        now(),
      ),
    ).toBeNull();
    expect(
      await authorizeWorkspace(
        db,
        principal,
        DEFAULT_WORKSPACE_ID,
        'manage-settings',
        now(),
      ),
    ).toBeNull();
    expect(
      await authorizeWorkspace(
        db,
        principal,
        DEFAULT_WORKSPACE_ID,
        'spend',
        now(),
      ),
    ).toBeNull();
    await db
      .update(mcpTokens)
      .set({ revokedAt: now() })
      .where(eq(mcpTokens.id, token.id));
    expect(
      await authorizeWorkspace(
        db,
        principal,
        DEFAULT_WORKSPACE_ID,
        'read',
        now(),
      ),
    ).toBeNull();
  });

  it('limits public claim attempts before acquiring the bootstrap transaction', async () => {
    const isolated = createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now,
      namespace: `${namespace}:claims`,
    });
    const token = await isolated.issueToken({ purpose: 'bootstrap' });
    for (let index = 0; index < 10; index += 1) {
      expect(
        await isolated.bootstrap({
          token: 'x'.repeat(43),
          email: 'claim@example.test',
          password: 'invented-claim-password',
        }),
      ).toBe(false);
    }
    expect(
      await isolated.bootstrap({
        token,
        email: 'claim@example.test',
        password: 'invented-claim-password',
      }),
    ).toBe(false);
  });

  it('local unlock recovers login attempts without creating a session or changing a password', async () => {
    const user = await owner();
    const [stored] = await db.select().from(users);
    if (stored === undefined) throw new Error('User missing');
    const counter = createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now,
      namespace: `${namespace}:unlock`,
    });
    for (let index = 0; index < 10; index += 1)
      expect(
        await counter.login({
          email: user.email,
          password: 'wrong-password',
          address: null,
        }),
      ).toBeNull();
    expect(
      await counter.login({
        email: user.email,
        password: user.password,
        address: null,
      }),
    ).toBeNull();
    const before = await db.select().from(sessions);
    expect(await counter.unlockAccount({ email: user.email })).toBe(true);
    expect(await db.select().from(sessions)).toEqual(before);
    expect((await db.select().from(users))[0]?.passwordHash).toBe(
      stored.passwordHash,
    );
    expect(
      await counter.login({
        email: user.email,
        password: user.password,
        address: null,
      }),
    ).not.toBeNull();
  });

  it('keeps a small database pool available while more bad logins than connections wait for password verification', async () => {
    const user = await owner();
    const [stored] = await db.select().from(users);
    if (stored === undefined) throw new Error('User missing');
    const client = postgres(database.url, { max: 2 });
    const limitedDb = drizzle({ client, schema, casing: 'snake_case' });
    let release: () => void = () => undefined;
    let signal: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      signal = resolve;
    });
    const limited = createAccounts({
      db: limitedDb,
      redis,
      now,
      namespace: `${namespace}:pool`,
      passwords: {
        hash: () => Promise.resolve(stored.passwordHash),
        verify: async () => {
          signal();
          await gate;
          return false;
        },
      },
    });
    const attempts = Array.from({ length: 6 }, () =>
      limited.login({
        email: user.email,
        password: 'invented-wrong-password',
        address: null,
      }),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await started;
      const available = await Promise.race([
        limitedDb
          .select({ id: users.id })
          .from(users)
          .then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => {
            resolve(false);
          }, 1000);
        }),
      ]);
      expect(available).toBe(true);
    } finally {
      clearTimeout(timer);
      release();
      const outcomes = await Promise.allSettled(attempts);
      await client.end({ timeout: 1 });
      expect(outcomes).toEqual(
        Array.from({ length: 6 }, () => ({ status: 'fulfilled', value: null })),
      );
    }
  });

  it('performs step-up using a single-connection database pool', async () => {
    const user = await owner();
    const client = postgres(database.url, {
      max: 1,
      connection: { idle_in_transaction_session_timeout: 1000 },
    });
    const limitedDb = drizzle({ client, schema, casing: 'snake_case' });
    const limited = createAccounts({
      passwords: testPasswordHasher(),
      db: limitedDb,
      redis,
      now,
      namespace,
    });
    try {
      expect(await limited.confirmPassword(user.token, user.password)).toBe(
        true,
      );
      expect(
        await writeSettings(
          limitedDb,
          {
            ...testEnv(),
            ENCRYPTION_KEY: randomBytes(32).toString('base64'),
          },
          DEFAULT_WORKSPACE_ID,
          {
            set: { GITHUB_TOKEN: 'invented-settings-token' },
            clear: [],
            revision: 0,
          },
          now(),
          {
            authorize: (tx) =>
              limited.confirmPassword(user.token, user.password, null, tx),
          },
        ),
      ).toBe('ok');
      expect(await limited.logoutEverywhere(user.token)).toBe(true);
    } finally {
      await client.end({ timeout: 1 });
    }
  });

  it('uses current membership and session validity, never super admin status as workspace authority', async () => {
    const user = await owner();
    const actor = await accounts.resolve(user.token);
    if (actor === null) throw new Error('Session missing');
    expect(
      await authorizeWorkspace(
        db,
        actor,
        DEFAULT_WORKSPACE_ID,
        'manage-members',
        now(),
      ),
    ).not.toBeNull();
    await db
      .update(memberships)
      .set({ role: 'member' })
      .where(eq(memberships.userId, actor.userId));
    expect(
      await authorizeWorkspace(
        db,
        actor,
        DEFAULT_WORKSPACE_ID,
        'triage',
        now(),
      ),
    ).not.toBeNull();
    expect(
      await authorizeWorkspace(
        db,
        actor,
        DEFAULT_WORKSPACE_ID,
        'manage-settings',
        now(),
      ),
    ).toBeNull();
    expect(
      await authorizeWorkspace(
        db,
        actor,
        DEFAULT_WORKSPACE_ID,
        'manage-members',
        now(),
      ),
    ).toBeNull();
    await accounts.logout(user.token);
    expect(
      await authorizeWorkspace(db, actor, DEFAULT_WORKSPACE_ID, 'read', now()),
    ).toBeNull();
  });

  it('limits spend to current admin and owner sessions, without a super admin override', async () => {
    const user = await owner();
    const actor = await accounts.resolve(user.token);
    if (actor === null) throw new Error('Session missing');
    for (const role of ['owner', 'admin', 'member'] as const) {
      await db
        .update(memberships)
        .set({ role })
        .where(eq(memberships.userId, actor.userId));
      const allowed = await authorizeWorkspace(
        db,
        actor,
        DEFAULT_WORKSPACE_ID,
        'spend',
        now(),
      );
      expect(allowed !== null).toBe(role !== 'member');
    }
    await db.delete(memberships).where(eq(memberships.userId, actor.userId));
    expect(
      await authorizeWorkspace(db, actor, DEFAULT_WORKSPACE_ID, 'spend', now()),
    ).toBeNull();
  });

  it('consumes only a password-reset token and revokes existing sessions', async () => {
    const user = await owner();
    const token = await accounts.issueToken({
      purpose: 'password-reset',
      email: user.email,
    });
    expect(token).not.toBeNull();
    expect(
      await accounts.resetPassword({
        token,
        password: 'invented-reset-password',
      }),
    ).toBe(true);
    expect(await accounts.resolve(user.token)).toBeNull();
    expect(
      await accounts.resetPassword({
        token,
        password: 'invented-another-password',
      }),
    ).toBe(false);
    expect(
      await accounts.login({
        email: user.email,
        password: 'invented-reset-password',
        address: null,
      }),
    ).not.toBeNull();
  });

  it('proves a step-up outside the transaction and refuses it once the password hash changes', async () => {
    const user = await owner();
    expect(await accounts.proveStepUp(user.token, 'wrong-password')).toBeNull();
    const proof = await accounts.proveStepUp(user.token, user.password);
    if (proof === null) throw new Error('Step-up failed');
    expect(
      await db.transaction((tx) => accounts.stepUpHolds(user.token, proof, tx)),
    ).toMatchObject({ userId: proof.userId });
    await db
      .update(users)
      .set({ passwordHash: 'replaced' })
      .where(eq(users.id, proof.userId));
    expect(
      await db.transaction((tx) => accounts.stepUpHolds(user.token, proof, tx)),
    ).toBeNull();
  });

  it('changes a password only with the acting account password and revokes every session', async () => {
    const user = await owner();
    const other = await accounts.login({ ...user, address: 'other-address' });
    expect(
      await accounts.changePassword(
        user.token,
        'wrong-password',
        'invented-new-password',
      ),
    ).toBe(false);
    expect(await accounts.resolve(user.token)).not.toBeNull();
    expect(
      await accounts.changePassword(
        user.token,
        user.password,
        'invented-new-password',
      ),
    ).toBe(true);
    expect(await accounts.resolve(user.token)).toBeNull();
    expect(await accounts.resolve(other?.token ?? '')).toBeNull();
    expect(
      await accounts.login({
        email: user.email,
        password: user.password,
        address: null,
      }),
    ).toBeNull();
    expect(
      await accounts.login({
        email: user.email,
        password: 'invented-new-password',
        address: null,
      }),
    ).not.toBeNull();
  });

  it('uses a locally issued claim once, and never reopens bootstrap', async () => {
    const token = await accounts.issueToken({ purpose: 'bootstrap' });
    expect(token).not.toBeNull();
    const input = {
      token,
      email: 'Owner@Example.test',
      password: 'invented-owner-password',
    };
    const created = await accounts.bootstrap(input);
    expect(created).toBe(true);
    expect(await accounts.bootstrap(input)).toBe(false);
    expect(await accounts.issueToken({ purpose: 'bootstrap' })).toBeNull();
    const signed = await accounts.login({
      email: 'owner@example.test',
      password: input.password,
      address: 'test-address',
    });
    expect(signed).not.toBeNull();
    const actor = await accounts.resolve(signed?.token ?? '');
    expect(actor).toMatchObject({ kind: 'session', superAdmin: true });
    await accounts.logout(signed?.token ?? '');
    expect(await accounts.resolve(signed?.token ?? '')).toBeNull();
  });
});

describe('shared attempt ceiling', { timeout: FLOOD_TIMEOUT_MS }, () => {
  const flood = AUTH_RATE_GLOBAL_MAX + 10;

  function isolated(name: string) {
    return createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now,
      namespace: `${namespace}:${name}`,
    });
  }

  it('does not let failed logins for invented emails block another user’s correct login', async () => {
    const user = await owner();
    const flooded = isolated('login-flood');
    for (let index = 0; index < flood; index += 1)
      expect(
        await flooded.login({
          email: `invented-${String(index)}@example.test`,
          password: 'wrong-password',
          address: null,
        }),
      ).toBeNull();
    expect(
      await flooded.login({
        email: 'invented-0@example.test',
        password: 'wrong-password',
        address: null,
      }),
    ).toBeNull();
    expect(
      await flooded.login({
        email: user.email,
        password: user.password,
        address: null,
      }),
    ).not.toBeNull();
  });

  it('does not let reset requests for invented emails drop another user’s reset mail', async () => {
    const user = await owner();
    const flooded = isolated('reset-flood');
    await Promise.all(
      Array.from({ length: flood }, (unused, index) =>
        flooded.requestReset({
          email: `invented-${String(index)}@example.test`,
          address: null,
        }),
      ),
    );
    await flooded.requestReset({ email: user.email, address: null });
    expect(
      await db
        .select()
        .from(accountMail)
        .where(eq(accountMail.email, user.email)),
    ).toHaveLength(1);
  });

  it('local unlock clears the shared ceiling for every operation', async () => {
    const user = await owner();
    const flooded = isolated('unlock-flood');
    const limiter = createAccountLimiter({
      redis,
      namespace: `${namespace}:unlock-flood`,
      now,
    });
    const operations = ['login', 'reset-request'] as const;
    for (const operation of operations)
      for (let index = 0; index < flood; index += 1)
        await limiter.reserve(operation, `invented-${String(index)}`, null);
    for (const operation of operations)
      expect(await limiter.reserve(operation, 'invented-0', null)).toBeNull();
    expect(await flooded.unlockAccount({ email: user.email })).toBe(true);
    for (const operation of operations)
      expect(
        await limiter.reserve(operation, 'invented-0', null),
      ).not.toBeNull();
  });
});
