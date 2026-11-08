import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as tables from '../src/db/schema.ts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { accountDigest } from '../src/accounts/accountDigest.ts';
import { authorizeWorkspace } from '../src/accounts/authorizeWorkspace.ts';
import { createAccounts } from '../src/accounts/createAccounts.ts';
import { createMcpTokens } from '../src/accounts/createMcpTokens.ts';
import {
  DEFAULT_WORKSPACE_ID,
  MCP_MAX_WORKSPACE_TOKENS,
  MCP_TOKEN_LAST_USED_MS,
  MCP_TOKEN_REVOKED,
  MEMBERS_LOCK_PREFIX,
  RECOVERY_PURPOSE,
  SETTINGS_ROW_ID,
} from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import {
  accountTokens,
  memberships,
  mcpTokens,
  adminSettings,
  securityEvents,
  sessions,
  users,
  workspaces,
} from '../src/db/schema.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testPasswordHasher } from '../src/testing/testPasswordHasher.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import { issueMcpTokenSchema } from '../src/schemas.ts';
import type { McpTokenIssueOutcome, StepUpProof } from '../src/types.ts';

const AT = new Date('2026-10-20T10:00:00Z');
const PASSWORD = 'invented-mcp-owner-password';
const LOCK_WAIT_ATTEMPTS = 100;
const LOCK_WAIT_STEP_MS = 20;
const OTHER = randomUUID();
const namespace = `test:mcp-tokens:${randomUUID()}`;
const redis = createRedis(loadConfig().REDIS_URL);
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let clock = AT;
const now = () => clock;
let accounts: ReturnType<typeof createAccounts>;
let tokens: ReturnType<typeof createMcpTokens>;
let userId: string;
let session: string;
let proof: StepUpProof | null;
let passwordHash: string;
const request = (extra = {}) =>
  issueMcpTokenSchema.parse({
    workspaceId: DEFAULT_WORKSPACE_ID,
    name: 'Invented client',
    scopes: ['read', 'triage', 'linear-write'],
    ...extra,
  });

function issued(value: McpTokenIssueOutcome) {
  if (value.status !== 'issued') throw new Error(`Not issued: ${value.status}`);
  return value;
}

async function untilLockWait() {
  for (let attempt = 0; attempt < LOCK_WAIT_ATTEMPTS; attempt += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
    );
    if ((row?.waiting ?? 0) > 0) return;
    await sleep(LOCK_WAIT_STEP_MS);
  }
  throw new Error('Token issue never waited on the changing password');
}

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await initializeSettings(db);
  await db.insert(workspaces).values({ id: OTHER, name: 'Other team' });
  passwordHash = await testPasswordHasher().hash(PASSWORD);
  accounts = createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    now,
    namespace,
  });
  tokens = createMcpTokens({
    passwords: testPasswordHasher(),
    db,
    redis,
    now,
    namespace,
    env: testEnv(),
  });
});

beforeEach(async () => {
  clock = AT;
  await db.delete(users);
  await db.delete(securityEvents);
  await db.update(workspaces).set({ status: 'active' });
  await db
    .update(adminSettings)
    .set({
      value: JSON.stringify({ values: {}, limits: {} }),
    })
    .where(eq(adminSettings.id, SETTINGS_ROW_ID));
  userId = randomUUID();
  session = randomBytes(32).toString('base64url');
  await db.insert(users).values({
    id: userId,
    email: `${userId}@example.test`,
    passwordHash,
    passwordChangedAt: AT,
    superAdmin: true,
  });
  await db
    .insert(memberships)
    .values({ userId, workspaceId: DEFAULT_WORKSPACE_ID, role: 'owner' });
  await db.insert(sessions).values({
    tokenDigest: accountDigest(session),
    userId,
    expiresAt: new Date('2026-11-01T00:00:00Z'),
  });
  proof = await accounts.proveStepUp(session, PASSWORD);
  expect(proof).not.toBeNull();
});

afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

describe('workspace MCP token service', () => {
  it('resolves live authority inside a caller transaction with a one-connection pool', async () => {
    const value = issued(
      await tokens.issueSuperAdmin(session, request(), proof),
    );
    const client = postgres(database.url, { max: 1 });
    const limited = drizzle({ client, schema: tables, casing: 'snake_case' });
    const reader = createMcpTokens({
      passwords: testPasswordHasher(),
      db: limited,
      redis,
      now,
      namespace,
      env: testEnv(),
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = limited.transaction((tx) =>
        reader.resolve(value.token, tx),
      );
      const deadline = new Promise<never>((resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('transaction resolution exceeded its bound'));
        }, 2000);
      });
      expect(await Promise.race([result, deadline])).toMatchObject({
        tokenId: value.metadata.id,
        workspaceId: DEFAULT_WORKSPACE_ID,
      });
    } finally {
      clearTimeout(timer);
      await client.end({ timeout: 1 });
    }
  });
  it('stores only the full-token digest, returns plaintext once and audits ids only', async () => {
    const value = issued(
      await tokens.issueSuperAdmin(session, request(), proof),
    );
    expect(value.token).toMatch(/^olt_[A-Za-z0-9_-]{43}$/);
    expect(value.metadata.expiresAt).toEqual(new Date('2027-01-18T10:00:00Z'));
    expect(value.metadata.createdBy).toBe(userId);
    const [row] = await db.select().from(mcpTokens);
    expect(row?.tokenDigest).toBe(accountDigest(value.token));
    const listing = await tokens.list(session, DEFAULT_WORKSPACE_ID);
    expect(listing).toEqual([value.metadata]);
    const events = await db.select().from(securityEvents);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      operation: 'mcp-token.issue',
      targetId: value.metadata.id,
      actorUserId: userId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      result: 'ok',
    });
    for (const safe of [row, listing, events])
      expect(JSON.stringify(safe)).not.toContain(value.token);
    expect(JSON.stringify(listing)).not.toContain(accountDigest(value.token));
  });

  it.each([
    { scopes: [] },
    { scopes: ['read', 'read'] },
    { scopes: ['spend'] },
    { lifetimeDays: 0 },
    { lifetimeDays: 91 },
    { lifetimeDays: null },
    { name: ' ' },
    { createdBy: randomUUID() },
  ])(
    'refuses invalid grants at the schema boundary without writes: %j',
    async (extra) => {
      expect(() => request(extra)).toThrow();
      expect(await db.select().from(mcpTokens)).toEqual([]);
      expect(await db.select().from(securityEvents)).toEqual([]);
    },
  );

  it.each([7, 30, 90])(
    'allows an explicit %i day finite lifetime',
    async (lifetimeDays) => {
      const value = issued(
        await tokens.issueSuperAdmin(session, request({ lifetimeDays }), proof),
      );
      expect(value.metadata.expiresAt.getTime() - AT.getTime()).toBe(
        lifetimeDays * 86_400_000,
      );
    },
  );

  it('requires proof and own live membership for restricted Super admin issuance', async () => {
    expect(await tokens.issue(session, request(), null)).toEqual({
      status: 'password',
    });
    expect(await tokens.issueSuperAdmin(session, request(), null)).toEqual({
      status: 'password',
    });
    expect(
      await tokens.issueSuperAdmin(
        session,
        request({ workspaceId: OTHER }),
        proof,
      ),
    ).toEqual({ status: 'refused' });
    await db
      .update(memberships)
      .set({ role: 'member' })
      .where(eq(memberships.userId, userId));
    expect(await tokens.issueSuperAdmin(session, request(), proof)).toEqual({
      status: 'refused',
    });
    await db
      .update(memberships)
      .set({ role: 'admin' })
      .where(eq(memberships.userId, userId));
    await db
      .update(users)
      .set({ superAdmin: false })
      .where(eq(users.id, userId));
    expect(await tokens.issueSuperAdmin(session, request(), proof)).toEqual({
      status: 'refused',
    });
    expect(await db.select().from(mcpTokens)).toEqual([]);
  });

  it('requires valid admin settings to issue, but not to revoke', async () => {
    const value = issued(
      await tokens.issueSuperAdmin(session, request(), proof),
    );
    await db.update(adminSettings).set({ value: '{"values":7}' });
    expect(await tokens.issueSuperAdmin(session, request(), proof)).toEqual({
      status: 'unavailable',
    });
    expect(
      await tokens.revoke(session, {
        workspaceId: DEFAULT_WORKSPACE_ID,
        tokenId: value.metadata.id,
      }),
    ).toBe('ok');
    expect(await tokens.resolve(value.token)).toBeNull();
  });

  it('uses the same service for ordinary tenant issuance without granting super admin powers', async () => {
    await db.update(users).set({ superAdmin: false });
    await db.update(memberships).set({ role: 'admin' });
    const value = issued(await tokens.issue(session, request(), proof));
    expect(value.metadata.createdBy).toBe(userId);
    const principal = await tokens.resolve(value.token);
    expect(principal?.scopes).toEqual(['read', 'triage', 'linear-write']);
    expect(principal).not.toHaveProperty('superAdmin');
    expect(await tokens.list(value.token, DEFAULT_WORKSPACE_ID)).toBeNull();
    await db.update(memberships).set({ role: 'member' });
    expect(await tokens.issue(session, request(), proof)).toEqual({
      status: 'refused',
    });
    expect(await tokens.list(session, DEFAULT_WORKSPACE_ID)).toBeNull();
    expect(
      await tokens.revoke(session, {
        workspaceId: DEFAULT_WORKSPACE_ID,
        tokenId: value.metadata.id,
      }),
    ).toBe('refused');
    expect((await tokens.resolve(value.token))?.scopes).toEqual([
      'read',
      'triage',
    ]);
  });

  it('fails closed on invalid stored scopes without trusting principal scope snapshots', async () => {
    const value = issued(
      await tokens.issueSuperAdmin(session, request(), proof),
    );
    await db.update(mcpTokens).set({ scopes: [] });
    expect(await tokens.resolve(value.token)).toBeNull();
    await db.update(mcpTokens).set({ scopes: ['read', 'read'] });
    expect(await tokens.resolve(value.token)).toBeNull();
  });

  it('checks live scopes, role, membership, enabled account and workspace on every use', async () => {
    const value = issued(
      await tokens.issueSuperAdmin(session, request(), proof),
    );
    const principal = await tokens.resolve(value.token);
    expect(principal?.scopes).toEqual(['read', 'triage', 'linear-write']);
    if (principal === null) throw new Error('Token did not resolve');
    expect(principal).not.toHaveProperty('superAdmin');
    expect(
      await authorizeWorkspace(db, principal, OTHER, 'read', now()),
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
    await db.update(mcpTokens).set({ scopes: ['read'] });
    expect(
      await authorizeWorkspace(
        db,
        principal,
        DEFAULT_WORKSPACE_ID,
        'triage',
        now(),
      ),
    ).toBeNull();
    await db.update(mcpTokens).set({ scopes: ['read', 'linear-write'] });
    await db.update(memberships).set({ role: 'member' });
    expect((await tokens.resolve(value.token))?.scopes).toEqual(['read']);
    expect(
      await authorizeWorkspace(
        db,
        principal,
        DEFAULT_WORKSPACE_ID,
        'linear-write',
        now(),
      ),
    ).toBeNull();
    await db.update(users).set({ superAdmin: false });
    expect((await tokens.resolve(value.token))?.scopes).toEqual(['read']);
    expect(
      await authorizeWorkspace(
        db,
        principal,
        DEFAULT_WORKSPACE_ID,
        'read',
        now(),
      ),
    ).not.toBeNull();
    await db.update(users).set({ superAdmin: true, disabledAt: AT });
    expect(await tokens.resolve(value.token)).toBeNull();
    await db.update(users).set({ disabledAt: null });
    await db
      .update(workspaces)
      .set({ status: 'suspended' })
      .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
    expect(await tokens.resolve(value.token)).toBeNull();
    await db.update(workspaces).set({ status: 'active' });
    await db.delete(memberships).where(eq(memberships.userId, userId));
    expect(await tokens.resolve(value.token)).toBeNull();
  });

  it('refuses wrong, expired and revoked tokens and throttles metadata writes', async () => {
    const value = issued(
      await tokens.issueSuperAdmin(
        session,
        request({ lifetimeDays: 7 }),
        proof,
      ),
    );
    expect(await tokens.resolve('wrong')).toBeNull();
    expect(await tokens.resolve(`olt_${'x'.repeat(43)}`)).toBeNull();
    const principal = await tokens.resolve(value.token);
    if (principal === null) throw new Error('Token did not resolve');
    await tokens.touch(principal);
    clock = new Date(AT.getTime() + 1000);
    await tokens.touch(principal);
    expect(
      (await tokens.list(session, DEFAULT_WORKSPACE_ID))?.[0]?.lastUsedAt,
    ).toEqual(AT);
    clock = new Date(AT.getTime() + MCP_TOKEN_LAST_USED_MS + 1);
    await tokens.touch(principal);
    expect(
      (await tokens.list(session, DEFAULT_WORKSPACE_ID))?.[0]?.lastUsedAt,
    ).toEqual(clock);
    clock = value.metadata.expiresAt;
    expect(await tokens.resolve(value.token)).toBeNull();
  });

  it('does not leak foreign metadata, revoke another scope or accept stale session authority', async () => {
    const value = issued(
      await tokens.issueSuperAdmin(session, request(), proof),
    );
    expect(await tokens.list(session, OTHER)).toBeNull();
    expect(
      await tokens.revoke(session, {
        workspaceId: OTHER,
        tokenId: value.metadata.id,
      }),
    ).toBe('refused');
    await db
      .insert(memberships)
      .values({ workspaceId: OTHER, userId, role: 'owner' });
    expect(
      await tokens.revoke(session, {
        workspaceId: OTHER,
        tokenId: value.metadata.id,
      }),
    ).toBe('missing');
    expect(await tokens.list(session, OTHER)).toEqual([]);
    await db.update(sessions).set({ revokedAt: AT });
    expect(await tokens.issueSuperAdmin(session, request(), proof)).toEqual({
      status: 'password',
    });
    expect(await tokens.list(session, DEFAULT_WORKSPACE_ID)).toBeNull();
    expect(
      await tokens.revoke(session, {
        workspaceId: DEFAULT_WORKSPACE_ID,
        tokenId: value.metadata.id,
      }),
    ).toBe('refused');
  });

  it('revokes idempotently and audits only the first change', async () => {
    const value = issued(
      await tokens.issueSuperAdmin(session, request(), proof),
    );
    const input = {
      workspaceId: DEFAULT_WORKSPACE_ID,
      tokenId: value.metadata.id,
    };
    expect(await tokens.revoke(session, input)).toBe('ok');
    expect(await tokens.revoke(session, input)).toBe('ok');
    expect(await tokens.resolve(value.token)).toBeNull();
    expect(
      await db
        .select()
        .from(securityEvents)
        .where(eq(securityEvents.operation, 'mcp-token.revoke')),
    ).toHaveLength(1);
  });

  it('refuses a token beyond the workspace live token cap until one is revoked or expires', async () => {
    const created = [];
    for (let index = 0; index < MCP_MAX_WORKSPACE_TOKENS; index += 1)
      created.push(issued(await tokens.issue(session, request(), proof)));
    expect((await tokens.issue(session, request(), proof)).status).toBe(
      'limit',
    );
    expect(
      (await tokens.issueSuperAdmin(session, request(), proof)).status,
    ).toBe('limit');
    expect(await db.select().from(mcpTokens)).toHaveLength(
      MCP_MAX_WORKSPACE_TOKENS,
    );
    const [first, second] = created;
    if (first === undefined || second === undefined)
      throw new Error('fixture missing');
    expect(
      await tokens.revoke(session, {
        workspaceId: DEFAULT_WORKSPACE_ID,
        tokenId: first.metadata.id,
      }),
    ).toBe('ok');
    issued(await tokens.issue(session, request(), proof));
    await db
      .update(mcpTokens)
      .set({ expiresAt: AT })
      .where(eq(mcpTokens.id, second.metadata.id));
    issued(await tokens.issue(session, request(), proof));
    expect((await tokens.issue(session, request(), proof)).status).toBe(
      'limit',
    );
  });

  it('rolls back token creation and revocation if the audit cannot be stored', async () => {
    const value = issued(
      await tokens.issueSuperAdmin(session, request(), proof),
    );
    await db.execute(
      sql`create function refuse_mcp_event() returns trigger language plpgsql as $$ begin raise exception 'invented audit failure'; end $$`,
    );
    await db.execute(
      sql`create trigger refuse_mcp_event before insert on security_events for each row execute function refuse_mcp_event()`,
    );
    try {
      await expect(
        tokens.issueSuperAdmin(session, request(), proof),
      ).rejects.toThrow();
      await expect(
        tokens.revoke(session, {
          workspaceId: DEFAULT_WORKSPACE_ID,
          tokenId: value.metadata.id,
        }),
      ).rejects.toThrow();
      expect(await db.select().from(mcpTokens)).toHaveLength(1);
      expect(await tokens.resolve(value.token)).not.toBeNull();
    } finally {
      await db.execute(sql`drop trigger refuse_mcp_event on security_events`);
      await db.execute(sql`drop function refuse_mcp_event()`);
    }
  });

  it.each(['proof', 'membership', 'super-admin', 'session', 'valid'] as const)(
    'rechecks %s after waiting for the shared member lock',
    async (change) => {
      let release: () => void = () => undefined;
      let held: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const locked = new Promise<void>((resolve) => {
        held = resolve;
      });
      const holder = db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${MEMBERS_LOCK_PREFIX + DEFAULT_WORKSPACE_ID}, 0))`,
        );
        held();
        await gate;
        if (change === 'proof')
          await tx
            .update(users)
            .set({ passwordHash: 'changed-invented-hash' })
            .where(eq(users.id, userId));
        if (change === 'membership')
          await tx.delete(memberships).where(eq(memberships.userId, userId));
        if (change === 'super-admin')
          await tx
            .update(users)
            .set({ superAdmin: false })
            .where(eq(users.id, userId));
        if (change === 'session')
          await tx.update(sessions).set({ revokedAt: AT });
      });
      await locked;
      const attempt = tokens.issueSuperAdmin(session, request(), proof);
      try {
        await expect
          .poll(async () => {
            const result = await db.execute(
              sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
            );
            return result.length;
          })
          .toBeGreaterThan(0);
      } finally {
        release();
      }
      await holder;
      const outcome = await attempt;
      if (change === 'valid') {
        expect(outcome.status).toBe('issued');
        expect(await db.select().from(mcpTokens)).toHaveLength(1);
        expect(await db.select().from(securityEvents)).toHaveLength(1);
      } else {
        expect(outcome).toEqual({
          status:
            change === 'proof' || change === 'session' ? 'password' : 'refused',
        });
        expect(await db.select().from(mcpTokens)).toEqual([]);
        expect(await db.select().from(securityEvents)).toEqual([]);
      }
    },
  );
});

describe('credential changes revoke the user’s MCP tokens', () => {
  const NEW_PASSWORD = 'invented-mcp-owner-new-password';

  it('waits for a password change in progress before issuing a token', async () => {
    const held = postgres(database.url, { max: 1 });
    try {
      let outcome: Promise<McpTokenIssueOutcome> | undefined;
      await held.begin(async (tx) => {
        await tx`update users set password_hash = ${`${passwordHash}-changed`} where id = ${userId}`;
        outcome = tokens.issueSuperAdmin(session, request(), proof);
        await untilLockWait();
      });
      expect((await outcome)?.status).not.toBe('issued');
    } finally {
      await held.end();
    }
  });

  async function issueEverywhere() {
    await db
      .insert(memberships)
      .values({ userId, workspaceId: OTHER, role: 'owner' });
    return [
      issued(await tokens.issueSuperAdmin(session, request(), proof)),
      issued(
        await tokens.issueSuperAdmin(
          session,
          request({ workspaceId: OTHER }),
          proof,
        ),
      ),
    ];
  }

  async function grant(purpose: 'password-reset' | typeof RECOVERY_PURPOSE) {
    const token = randomBytes(32).toString('base64url');
    await db.insert(accountTokens).values({
      purpose,
      userId: purpose === RECOVERY_PURPOSE ? null : userId,
      tokenDigest: accountDigest(token),
      expiresAt: new Date('2026-10-21T00:00:00Z'),
    });
    return token;
  }

  const changes = {
    reset: async () =>
      accounts.resetPassword({
        token: await grant('password-reset'),
        password: NEW_PASSWORD,
      }),
    recovery: async () =>
      accounts.recover({
        token: await grant(RECOVERY_PURPOSE),
        email: `${userId}@example.test`,
        password: NEW_PASSWORD,
      }),
    passwordChange: () =>
      accounts.changePassword(session, PASSWORD, NEW_PASSWORD),
    signOutEverywhere: () => accounts.logoutEverywhere(session),
  };

  it.each(Object.keys(changes) as (keyof typeof changes)[])(
    'revokes every live token the user created on %s',
    async (change) => {
      const live = await issueEverywhere();
      for (const value of live)
        expect(await tokens.resolve(value.token)).not.toBeNull();
      expect(await changes[change]()).toBe(true);
      for (const value of live)
        expect(await tokens.resolve(value.token)).toBeNull();
      expect(
        (
          await db
            .select({ targetId: securityEvents.targetId })
            .from(securityEvents)
            .where(eq(securityEvents.operation, MCP_TOKEN_REVOKED))
        )
          .map(({ targetId }) => targetId)
          .sort(),
      ).toEqual(live.map((value) => value.metadata.id).sort());
    },
  );
});
