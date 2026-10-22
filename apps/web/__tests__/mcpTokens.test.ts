import { randomBytes, randomUUID } from 'node:crypto';

import {
  ACCOUNT_SESSION_MS,
  createAccounts,
  createDb,
  createMcpTokens,
  issueMcpTokenSchema,
  createPasswordHasher,
  createRedis,
  DEFAULT_WORKSPACE_ID,
  loadBootstrapConfig,
  runMigrations,
  schema,
  SETTINGS_ROW_ID,
  type WorkspaceRole,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { eq, sql } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { accountDigest } from '../../../packages/core/src/accounts/accountDigest.ts';
import { issueMcpTokenAction } from '../lib/mcp/actions/issueMcpTokenAction.ts';
import { revokeMcpTokenAction } from '../lib/mcp/actions/revokeMcpTokenAction.ts';
import { getMcpTokens } from '../lib/mcp/queries/getMcpTokens.ts';
import { SESSION_COOKIE } from '../lib/constants.ts';

const {
  mockDb,
  mockAccounts,
  mockTokens,
  mockConfig,
  jar,
  origin,
  rollout,
  log,
} = vi.hoisted(() => ({
  mockDb: vi.fn(),
  mockAccounts: vi.fn(),
  mockTokens: vi.fn(),
  mockConfig: vi.fn(),
  jar: new Map<string, string>(),
  origin: { value: 'http://localhost:3459' },
  rollout: { enabled: false },
  log: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => {
        const value = jar.get(name);
        return value === undefined ? undefined : { value };
      },
    }),
  headers: () => Promise.resolve(new Headers({ origin: origin.value })),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockDb }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverMcpTokens.ts', () => ({
  serverMcpTokens: mockTokens,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ error: log }),
}));
vi.mock('../../../packages/core/src/accounts/tenancyEnabled.ts', () => ({
  tenancyEnabled: () => rollout.enabled,
}));

const {
  users,
  memberships,
  sessions,
  mcpTokens,
  securityEvents,
  workspaces,
  instanceSettings,
} = schema;
const env = testEnv();
const redis = createRedis(loadBootstrapConfig(env).REDIS_URL);
const namespace = `test:web-mcp:${randomUUID()}`;
const password = 'invented-mcp-action-password';
const OTHER = randomUUID();
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let accounts: ReturnType<typeof createAccounts>;
let tokens: ReturnType<typeof createMcpTokens>;
let hash: string;
let userId: string;
let session: string;

async function person(role: WorkspaceRole = 'owner', operator = true) {
  const id = randomUUID();
  const credential = randomBytes(32).toString('base64url');
  await db.insert(users).values({
    id,
    email: `${id}@example.test`,
    passwordHash: hash,
    passwordChangedAt: new Date(),
    operator,
  });
  await db
    .insert(memberships)
    .values({ workspaceId: DEFAULT_WORKSPACE_ID, userId: id, role });
  await db.insert(sessions).values({
    userId: id,
    tokenDigest: accountDigest(credential),
    expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
  });
  return { id, credential };
}
const grant = (extra = {}) => ({
  name: 'Invented desktop client',
  scopes: ['read', 'triage'],
  ...extra,
});
const issue = (
  form: unknown = grant(),
  proof: unknown = password,
  workspaceId = DEFAULT_WORKSPACE_ID,
) => issueMcpTokenAction(workspaceId, form, proof);
async function issued() {
  const outcome = await issue();
  if (outcome.status !== 'issued') throw new Error(outcome.status);
  return outcome;
}
async function written() {
  return {
    tokens: await db.select().from(mcpTokens),
    events: await db.select().from(securityEvents),
  };
}

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await initializeSettings(db, env);
  await db
    .insert(workspaces)
    .values({ id: OTHER, name: 'Invented other workspace' });
  hash = await createPasswordHasher().hash(password);
  accounts = createAccounts({ db, redis, now: () => new Date(), namespace });
  tokens = createMcpTokens({
    db,
    redis,
    env,
    now: () => new Date(),
    namespace,
  });
  mockDb.mockReturnValue(db);
  mockAccounts.mockReturnValue(accounts);
  mockTokens.mockReturnValue(tokens);
  mockConfig.mockReturnValue({
    ...loadBootstrapConfig(env),
    APP_URL: origin.value,
    TRUSTED_PROXY: false,
  });
});
beforeEach(async () => {
  vi.restoreAllMocks();
  log.mockClear();
  rollout.enabled = true;
  origin.value = 'http://localhost:3459';
  jar.clear();
  await db.delete(users);
  await db.delete(securityEvents);
  await db.update(workspaces).set({ status: 'active' });
  await db
    .update(instanceSettings)
    .set({
      value: JSON.stringify({ values: {}, limits: {} }),
      envImportedAt: new Date(),
    })
    .where(eq(instanceSettings.id, SETTINGS_ROW_ID));
  const owner = await person();
  userId = owner.id;
  session = owner.credential;
  jar.set(SESSION_COOKIE, session);
});
afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

describe('MCP token web boundaries', () => {
  it('lets a server admin create a token before the rollout through the operator path', async () => {
    rollout.enabled = false;
    const ordinary = vi.spyOn(tokens, 'issue');
    const operatorPath = vi.spyOn(tokens, 'issueOperator');
    const created = await issued();
    expect(operatorPath).toHaveBeenCalledTimes(1);
    expect(ordinary).not.toHaveBeenCalled();
    const saved = await written();
    expect(saved.tokens).toHaveLength(1);
    expect(JSON.stringify(saved)).not.toContain(created.token);
    expect(saved.events).toHaveLength(1);
    expect((await getMcpTokens(DEFAULT_WORKSPACE_ID)).issuanceEnabled).toBe(
      true,
    );
  });

  it.each(['operator', 'membership', 'password', 'session'])(
    'refuses a server admin whose %s changes during step-up before the rollout',
    async (change) => {
      rollout.enabled = false;
      const prove = accounts.proveStepUp;
      vi.spyOn(accounts, 'proveStepUp').mockImplementationOnce(
        async (...args) => {
          const proof = await prove(...args);
          if (change === 'operator')
            await db.update(users).set({ operator: false });
          if (change === 'membership')
            await db.update(memberships).set({ role: 'member' });
          if (change === 'password')
            await db
              .update(users)
              .set({ passwordHash: 'invented-replaced-hash' });
          if (change === 'session')
            await db.update(sessions).set({ revokedAt: new Date() });
          return proof;
        },
      );
      expect(await issue()).toEqual({
        status:
          change === 'operator' || change === 'membership'
            ? 'forbidden'
            : 'password',
      });
      expect(await written()).toEqual({ tokens: [], events: [] });
    },
  );

  it('refuses bad Origin before reading a session or proving a password', async () => {
    origin.value = 'https://foreign.invalid';
    const resolve = vi.spyOn(accounts, 'resolve');
    const proof = vi.spyOn(accounts, 'proveStepUp');
    expect(await issue()).toEqual({ status: 'forbidden' });
    expect(
      await revokeMcpTokenAction(DEFAULT_WORKSPACE_ID, {
        tokenId: randomUUID(),
      }),
    ).toEqual({ status: 'forbidden' });
    expect(resolve).not.toHaveBeenCalled();
    expect(proof).not.toHaveBeenCalled();
    expect(await written()).toEqual({ tokens: [], events: [] });
  });

  it.each([
    'member',
    'foreign',
    'signed-out',
    'suspended',
    'non-operator-before-rollout',
  ])('refuses %s actions and metadata without disclosure', async (kind) => {
    const created = await issued();
    let workspaceId = DEFAULT_WORKSPACE_ID;
    if (kind === 'member') await db.update(memberships).set({ role: 'member' });
    if (kind === 'foreign') workspaceId = OTHER;
    if (kind === 'signed-out') jar.clear();
    if (kind === 'suspended')
      await db.update(workspaces).set({ status: 'suspended' });
    if (kind === 'non-operator-before-rollout') {
      rollout.enabled = false;
      await db.update(users).set({ operator: false });
    }
    const before = await written();
    const proof = vi.spyOn(accounts, 'proveStepUp');
    expect(await issue(grant(), password, workspaceId)).toEqual({
      status: 'forbidden',
    });
    expect(
      await revokeMcpTokenAction(workspaceId, { tokenId: created.metadata.id }),
    ).toEqual({ status: 'forbidden' });
    await expect(getMcpTokens(workspaceId)).rejects.toThrow('not-found');
    expect(proof).not.toHaveBeenCalled();
    expect(await written()).toEqual(before);
  });

  it.each([
    grant({ name: '' }),
    grant({ scopes: [] }),
    grant({ scopes: ['spend'] }),
    grant({ scopes: ['read', 'read'] }),
    grant({ lifetimeDays: 365 }),
    grant({ createdBy: randomUUID() }),
    grant({ workspaceId: OTHER }),
    grant({ operatorOnly: true }),
  ])('refuses malformed grants before proof or writes: %j', async (form) => {
    const proof = vi.spyOn(accounts, 'proveStepUp');
    expect(await issue(form)).toEqual({ status: 'invalid' });
    expect(proof).not.toHaveBeenCalled();
    expect(await written()).toEqual({ tokens: [], events: [] });
  });

  it('refuses malformed passwords and revoke forms before core mutation', async () => {
    const proof = vi.spyOn(accounts, 'proveStepUp');
    const revoke = vi.spyOn(tokens, 'revoke');
    expect(await issue(grant(), 7)).toEqual({ status: 'invalid' });
    expect(
      await revokeMcpTokenAction(DEFAULT_WORKSPACE_ID, { tokenId: 'invalid' }),
    ).toEqual({ status: 'invalid' });
    expect(
      await revokeMcpTokenAction(DEFAULT_WORKSPACE_ID, {
        tokenId: randomUUID(),
        password,
      }),
    ).toEqual({ status: 'invalid' });
    expect(proof).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
  });

  it('returns plaintext only on issuance, metadata only on subsequent reads', async () => {
    const created = await issued();
    expect(created.token).toMatch(/^olt_[A-Za-z0-9_-]{43}$/);
    expect(created.metadata.createdBy).toBe(userId);
    expect(created.metadata.expiresAt).toBe(
      new Date(
        new Date(created.metadata.createdAt).getTime() +
          90 * 24 * 60 * 60 * 1000,
      ).toISOString(),
    );
    const data = await getMcpTokens(DEFAULT_WORKSPACE_ID);
    expect(data).toMatchObject({
      workspaceId: DEFAULT_WORKSPACE_ID,
      issuanceEnabled: true,
      scopes: ['read', 'triage', 'linear-write'],
      lifetimes: [7, 30, 90],
      defaultLifetimeDays: 90,
      nameMax: 80,
    });
    expect(data.tokens).toEqual([
      { ...created.metadata, creatorEmail: `${userId}@example.test` },
    ]);
    const saved = await written();
    expect(JSON.stringify(data)).not.toContain(created.token);
    expect(JSON.stringify(data)).not.toContain(saved.tokens[0]?.tokenDigest);
    expect(JSON.stringify(saved)).not.toContain(created.token);
    expect(saved.events).toHaveLength(1);
    expect(log).not.toHaveBeenCalled();
  });

  it.each(['owner', 'admin'] as const)(
    'uses ordinary issuance for a future %s without operator powers',
    async (role) => {
      await db.update(memberships).set({ role });
      await db.update(users).set({ operator: false });
      const created = await issue(
        grant({ scopes: ['read', 'linear-write'], lifetimeDays: 7 }),
      );
      expect(created.status).toBe('issued');
      if (created.status !== 'issued') throw new Error(created.status);
      expect(created.metadata.scopes).toEqual(['read', 'linear-write']);
      expect(created.metadata.createdBy).toBe(userId);
      expect(
        new Date(created.metadata.expiresAt).getTime() -
          new Date(created.metadata.createdAt).getTime(),
      ).toBe(7 * 24 * 60 * 60 * 1000);
    },
  );

  it('keeps expired and revoked metadata available with serialized activity times', async () => {
    const expired = await issued();
    const revoked = await issued();
    const earlier = new Date('2026-01-01T00:00:00Z');
    await db
      .update(mcpTokens)
      .set({ expiresAt: earlier, lastUsedAt: earlier })
      .where(eq(mcpTokens.id, expired.metadata.id));
    expect(
      await revokeMcpTokenAction(DEFAULT_WORKSPACE_ID, {
        tokenId: revoked.metadata.id,
      }),
    ).toEqual({ status: 'ok' });
    const data = await getMcpTokens(DEFAULT_WORKSPACE_ID);
    expect(data.tokens).toHaveLength(2);
    expect(
      data.tokens.find((row) => row.id === expired.metadata.id),
    ).toMatchObject({
      expiresAt: earlier.toISOString(),
      lastUsedAt: earlier.toISOString(),
      revokedAt: null,
    });
    expect(
      data.tokens.find((row) => row.id === revoked.metadata.id)?.revokedAt,
    ).toEqual(expect.any(String));
    expect(JSON.stringify(data)).not.toContain(expired.token);
    expect(JSON.stringify(data)).not.toContain(revoked.token);
  });

  it('returns no foreign token or creator metadata', async () => {
    const created = await issued();
    const otherUser = await person();
    await db
      .insert(memberships)
      .values({ workspaceId: OTHER, userId: otherUser.id, role: 'owner' });
    const proof = await accounts.proveStepUp(otherUser.credential, password);
    const foreign = await tokens.issue(
      otherUser.credential,
      issueMcpTokenSchema.parse({
        workspaceId: OTHER,
        ...grant({ name: 'Foreign private client' }),
      }),
      proof,
    );
    if (foreign.status !== 'issued') throw new Error(foreign.status);
    const before = await written();
    expect(
      await revokeMcpTokenAction(DEFAULT_WORKSPACE_ID, {
        tokenId: foreign.metadata.id,
      }),
    ).toEqual({ status: 'missing' });
    expect(await written()).toEqual(before);
    const data = await getMcpTokens(DEFAULT_WORKSPACE_ID);
    expect(data.tokens.map((row) => row.id)).toEqual([created.metadata.id]);
    expect(JSON.stringify(data)).not.toContain('Foreign private client');
    expect(JSON.stringify(data)).not.toContain(`${otherUser.id}@example.test`);
  });

  it('writes nothing on a wrong password', async () => {
    expect(await issue(grant(), 'invented-wrong-password')).toEqual({
      status: 'password',
    });
    expect(await written()).toEqual({ tokens: [], events: [] });
  });

  it.each(['membership', 'password', 'session'])(
    'rechecks %s after step-up before committing issuance',
    async (change) => {
      const prove = accounts.proveStepUp;
      vi.spyOn(accounts, 'proveStepUp').mockImplementationOnce(
        async (...args) => {
          const proof = await prove(...args);
          if (change === 'membership')
            await db.update(memberships).set({ role: 'member' });
          if (change === 'password')
            await db
              .update(users)
              .set({ passwordHash: 'invented-replaced-hash' });
          if (change === 'session')
            await db.update(sessions).set({ revokedAt: new Date() });
          return proof;
        },
      );
      expect(await issue()).toEqual({
        status: change === 'membership' ? 'forbidden' : 'password',
      });
      expect(await written()).toEqual({ tokens: [], events: [] });
    },
  );

  it('revokes without proof while operator settings are broken and is idempotent', async () => {
    const created = await issued();
    await db.update(instanceSettings).set({ value: 'damaged' });
    const proof = vi.spyOn(accounts, 'proveStepUp');
    const form = { tokenId: created.metadata.id };
    expect(await revokeMcpTokenAction(DEFAULT_WORKSPACE_ID, form)).toEqual({
      status: 'ok',
    });
    expect(await revokeMcpTokenAction(DEFAULT_WORKSPACE_ID, form)).toEqual({
      status: 'ok',
    });
    expect(proof).not.toHaveBeenCalled();
    expect((await written()).events).toHaveLength(2);
    expect(
      (await getMcpTokens(DEFAULT_WORKSPACE_ID)).tokens[0]?.revokedAt,
    ).not.toBeNull();
  });

  it('rechecks revocation authority after admission and never changes a foreign id', async () => {
    const created = await issued();
    expect(
      await revokeMcpTokenAction(DEFAULT_WORKSPACE_ID, {
        tokenId: randomUUID(),
      }),
    ).toEqual({ status: 'missing' });
    const { revoke } = tokens;
    vi.spyOn(tokens, 'revoke').mockImplementationOnce(async (...args) => {
      await db.update(memberships).set({ role: 'member' });
      return revoke(...args);
    });
    expect(
      await revokeMcpTokenAction(DEFAULT_WORKSPACE_ID, {
        tokenId: created.metadata.id,
      }),
    ).toEqual({ status: 'forbidden' });
    expect((await written()).tokens[0]?.revokedAt).toBeNull();
    expect((await written()).events).toHaveLength(1);
  });

  it.each(['issue', 'revoke'])(
    'rolls back %s audit failures and logs no raw error, password or token',
    async (operation) => {
      const created = operation === 'revoke' ? await issued() : null;
      const before = await written();
      const sentinel = 'invented-sensitive-query-sentinel';
      await db.execute(
        sql.raw(
          `create function reject_mcp_event() returns trigger language plpgsql as $$ begin raise exception '${sentinel}'; end $$`,
        ),
      );
      await db.execute(
        sql`create trigger reject_mcp_event before insert on security_events for each row execute function reject_mcp_event()`,
      );
      try {
        const outcome =
          created === null
            ? await issue()
            : await revokeMcpTokenAction(DEFAULT_WORKSPACE_ID, {
                tokenId: created.metadata.id,
              });
        expect(outcome).toEqual({ status: 'failed' });
        expect(await written()).toEqual(before);
        expect(log).toHaveBeenCalledWith(
          expect.objectContaining({
            operation: `mcp-token.${operation}`,
          }),
          'MCP token operation unavailable',
        );
        expect(JSON.stringify(log.mock.calls)).not.toMatch(
          /invented-sensitive-query-sentinel|invented-mcp-action-password|olt_|token_digest|insert into/i,
        );
      } finally {
        await db.execute(sql`drop trigger reject_mcp_event on security_events`);
        await db.execute(sql`drop function reject_mcp_event()`);
      }
    },
  );

  it('sanitizes query errors and invalid workspace ids', async () => {
    const list = vi.spyOn(tokens, 'list');
    await expect(getMcpTokens('invalid')).rejects.toThrow('not-found');
    expect(list).not.toHaveBeenCalled();
    list.mockRejectedValueOnce(new Error('invented-sensitive-query-sentinel'));
    await expect(getMcpTokens(DEFAULT_WORKSPACE_ID)).rejects.toThrow(
      'MCP tokens are unavailable',
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain(
      'invented-sensitive-query-sentinel',
    );
  });
});
