import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { authorizeWorkspace } from '../src/accounts/authorizeWorkspace.ts';
import { createAccounts } from '../src/accounts/createAccounts.ts';
import { createMcpTokens } from '../src/accounts/createMcpTokens.ts';
import { createMembers } from '../src/accounts/createMembers.ts';
import { DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { memberships, users, workspaces } from '../src/db/schema.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testPasswordHasher } from '../src/testing/testPasswordHasher.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import type { WorkspaceRole } from '../src/types.ts';

const PASSWORD = 'invented-cutover-password';
const namespace = `test:tenancy-activation:${randomUUID()}`;
const redis = createRedis(loadConfig().REDIS_URL);
const now = () => new Date();
let db: ReturnType<typeof createDb>;
let dispose = () => Promise.resolve();
let passwordHash: string;
let accounts: ReturnType<typeof createAccounts>;
let tokens: ReturnType<typeof createMcpTokens>;
let members: ReturnType<typeof createMembers>;

beforeAll(async () => {
  const database = await createTestDatabase();
  dispose = database.drop;
  await runMigrations(database.url);
  db = createDb(database.url);
  dispose = async () => {
    try {
      await db.$client.end();
    } finally {
      await database.drop();
    }
  };
  await initializeSettings(db);
  passwordHash = await testPasswordHasher().hash(PASSWORD);
  const options = {
    db,
    redis,
    now,
    namespace,
    passwords: testPasswordHasher(),
  };
  accounts = createAccounts(options);
  tokens = createMcpTokens({ ...options, env: testEnv() });
  members = createMembers(options);
});

beforeEach(async () => {
  await db.delete(users);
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

async function person(role: WorkspaceRole | null, superAdmin = false) {
  const [user] = await db
    .insert(users)
    .values({
      email: `${randomUUID()}@example.test`,
      passwordHash,
      passwordChangedAt: now(),
      superAdmin,
    })
    .returning();
  if (user === undefined) throw new Error('Missing invented user');
  if (role !== null)
    await db.insert(memberships).values({
      userId: user.id,
      workspaceId: DEFAULT_WORKSPACE_ID,
      role,
    });
  const signed = await accounts.login({
    email: user.email,
    password: PASSWORD,
    address: null,
  });
  if (signed === null) throw new Error('Ordinary account cannot sign in');
  const actor = await accounts.resolve(signed.token);
  if (actor === null) throw new Error('Missing live actor');
  return { user, signed, actor };
}

describe('tenant activation with production authority', () => {
  it.each<WorkspaceRole>(['owner', 'admin', 'member'])(
    'admits an ordinary %s only within current membership and capabilities',
    async (role) => {
      const { actor } = await person(role);
      expect(
        await authorizeWorkspace(
          db,
          actor,
          DEFAULT_WORKSPACE_ID,
          'read',
          now(),
        ),
      ).toMatchObject({ role });
      expect(
        (await authorizeWorkspace(
          db,
          actor,
          DEFAULT_WORKSPACE_ID,
          'issue-mcp',
          now(),
        )) !== null,
      ).toBe(role !== 'member');
      expect(
        (await authorizeWorkspace(
          db,
          actor,
          DEFAULT_WORKSPACE_ID,
          'manage-members',
          now(),
        )) !== null,
      ).toBe(role === 'owner');
      await db.delete(memberships).where(eq(memberships.userId, actor.userId));
      expect(
        await authorizeWorkspace(
          db,
          actor,
          DEFAULT_WORKSPACE_ID,
          'read',
          now(),
        ),
      ).toBeNull();
    },
  );

  it('does not grant workspace access from the Super admin flag', async () => {
    const { actor } = await person(null, true);
    expect(
      await authorizeWorkspace(db, actor, DEFAULT_WORKSPACE_ID, 'read', now()),
    ).toBeNull();
  });

  it('issues an ordinary owner token while retaining the restricted CLI seam', async () => {
    const { signed } = await person('owner');
    const proof = await accounts.proveStepUp(signed.token, PASSWORD);
    const grant = {
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Invented ordinary client',
      scopes: ['read'] as const,
      lifetimeDays: 7 as const,
    };
    const input = { ...grant, scopes: [...grant.scopes] };
    expect(await tokens.issueSuperAdmin(signed.token, input, proof)).toEqual({
      status: 'refused',
    });
    const issued = await tokens.issue(signed.token, input, proof);
    expect(issued.status).toBe('issued');
    if (issued.status !== 'issued') throw new Error('Missing scoped token');
    const principal = await tokens.resolve(issued.token);
    expect(principal).toMatchObject({ workspaceId: DEFAULT_WORKSPACE_ID });
    const foreign = randomUUID();
    await db.insert(workspaces).values({ id: foreign, name: 'Foreign team' });
    try {
      if (principal === null) throw new Error('Missing token principal');
      expect(
        await authorizeWorkspace(db, principal, foreign, 'read', now()),
      ).toBeNull();
    } finally {
      await db.delete(workspaces).where(eq(workspaces.id, foreign));
    }
  });

  it('allows only an ordinary owner to invite another person', async () => {
    const owner = await person('owner');
    const admin = await person('admin');
    const input = {
      kind: 'invite',
      workspaceId: DEFAULT_WORKSPACE_ID,
      email: 'invited@example.test',
      role: 'member',
      password: PASSWORD,
      address: null,
    };
    expect(await members.change(admin.signed.token, input)).toEqual({
      status: 'forbidden',
    });
    expect(await members.change(owner.signed.token, input)).toMatchObject({
      status: 'invited',
    });
  });
});
