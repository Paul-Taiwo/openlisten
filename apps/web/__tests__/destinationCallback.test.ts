import { randomBytes, randomUUID } from 'node:crypto';

import {
  ACCOUNT_SESSION_MS,
  createAccounts,
  createDb,
  createRedis,
  DEFAULT_WORKSPACE_ID,
  loadBootstrapConfig,
  openOAuthIntent,
  runMigrations,
  saveOAuthApplication,
  schema,
  startDestinationConnect,
  type WorkspaceRole,
} from '@openlisten/core';
import {
  createTestDatabase,
  testEnv,
  testPasswordHasher,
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
import { GET } from '../app/api/destinations/oauth/[provider]/callback/route.ts';
import { SESSION_COOKIE, WORKSPACE_COOKIE } from '../lib/constants.ts';
import { callbackUrl } from '../lib/oauth/callbackUrl.ts';
import { destinationCallback } from '../lib/oauth/destinationCallback.ts';

const {
  mockDb,
  mockAccounts,
  mockConfig,
  mockHealthy,
  mockWorkspaceFetch,
  mockProviderFetch,
  mockLog,
  jar,
} = vi.hoisted(() => ({
  mockDb: vi.fn(),
  mockAccounts: vi.fn(),
  mockConfig: vi.fn(),
  mockHealthy: vi.fn(),
  mockWorkspaceFetch: vi.fn(),
  mockProviderFetch: vi.fn(),
  mockLog: vi.fn(),
  jar: new Map<string, string>(),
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
}));
vi.mock('@openlisten/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/core')>()),
  workspaceFetch: mockWorkspaceFetch,
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockDb }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));
vi.mock('../lib/auth/adminSettingsHealthy.ts', () => ({
  adminSettingsHealthy: mockHealthy,
}));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ error: mockLog }),
}));

const {
  users,
  memberships,
  sessions,
  workspaces,
  oauthIntents,
  providerCleanup,
} = schema;
const APP_URL = 'https://listen.example.test';
const KEY = randomBytes(32).toString('base64');
const env = testEnv({ ENCRYPTION_KEY: KEY });
const OTHER = randomUUID();
const slackReply = {
  ok: true,
  scope: 'incoming-webhook',
  team: { id: 'T1', name: 'Northwind HQ' },
  incoming_webhook: {
    channel: '#zuripay-alerts',
    channel_id: 'C1',
    configuration_url: 'https://northwind.slack.com/services/B1',
    url: 'https://hooks.slack.com/services/T1/B1/invented',
  },
};

const redis = createRedis(loadBootstrapConfig(env).REDIS_URL);
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let userId: string;
let sessionId: string;
let projectId: string;

async function application() {
  const [current] = await db.select().from(schema.oauthApplications);
  await saveOAuthApplication(
    db,
    env,
    {
      provider: 'slack',
      applicationId: current?.id ?? null,
      revision: current?.revision ?? null,
      clientId:
        current === undefined ? 'invented-client' : 'replacement-client',
      clientSecret: 'invented-secret',
      enabled: true,
    },
    {
      acknowledged: true,
      actorUserId: userId,
      now: new Date(),
      authorize: () => Promise.resolve(true),
    },
  );
}

async function started(): Promise<string> {
  const outcome = await startDestinationConnect(db, env, {
    provider: 'slack',
    projectId,
    actorId: userId,
    sessionId,
    redirectUri: callbackUrl('slack', APP_URL) ?? '',
    now: new Date(),
    authorize: () => Promise.resolve(true),
  });
  if (outcome.status !== 'started') throw new Error(outcome.status);
  return new URL(outcome.url).searchParams.get('state') ?? '';
}

const callback = (state: string, extra = '') =>
  destinationCallback(
    `${APP_URL}/api/destinations/oauth/slack/callback?state=${state}&code=invented-code${extra}`,
    'slack',
  );

async function states() {
  return (
    await db.select({ state: oauthIntents.state }).from(oauthIntents)
  ).map((row) => row.state);
}

async function failIntentWrites(condition: string, times: number) {
  await db.execute(
    sql.raw(
      `create sequence invented_intent_failures; create function invented_intent_failure() returns trigger language plpgsql as $$ begin if OLD.state = 'exchanging' and (${condition}) and nextval('invented_intent_failures') <= ${String(times)} then raise exception 'invented-store-failure'; end if; return NEW; end $$; create trigger invented_intent_failure before update on oauth_intents for each row execute function invented_intent_failure()`,
    ),
  );
}

async function restoreIntentWrites() {
  await db.execute(
    sql.raw(
      'drop trigger invented_intent_failure on oauth_intents; drop function invented_intent_failure(); drop sequence invented_intent_failures',
    ),
  );
}

async function role(next: WorkspaceRole) {
  await db
    .update(memberships)
    .set({ role: next })
    .where(eq(memberships.userId, userId));
}

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await db.insert(workspaces).values({ id: OTHER, name: 'Invented other' });
  userId = randomUUID();
  await db.insert(users).values({
    id: userId,
    email: 'admin@example.test',
    passwordHash: 'unused',
    passwordChangedAt: new Date(),
    superAdmin: true,
  });
  await db.insert(memberships).values([
    { workspaceId: DEFAULT_WORKSPACE_ID, userId, role: 'admin' },
    { workspaceId: OTHER, userId, role: 'admin' },
  ]);
  const credential = randomBytes(32).toString('base64url');
  const [session] = await db
    .insert(sessions)
    .values({
      userId,
      tokenDigest: accountDigest(credential),
      expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
    })
    .returning({ id: sessions.id });
  sessionId = session?.id ?? '';
  jar.set(SESSION_COOKIE, credential);
  const [project] = await db
    .insert(schema.projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Zuripay',
    })
    .returning({ id: schema.projects.id });
  projectId = project?.id ?? '';
  mockDb.mockReturnValue(db);
  mockAccounts.mockReturnValue(
    createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now: () => new Date(),
      namespace: `test:web-connect:${randomUUID()}`,
    }),
  );
  vi.stubEnv('ENCRYPTION_KEY', KEY);
});

beforeEach(async () => {
  vi.clearAllMocks();
  jar.set(WORKSPACE_COOKIE, DEFAULT_WORKSPACE_ID);
  mockConfig.mockReturnValue({ APP_URL });
  mockHealthy.mockResolvedValue(true);
  mockProviderFetch.mockImplementation(() =>
    Promise.resolve(Response.json(slackReply)),
  );
  mockWorkspaceFetch.mockReturnValue(mockProviderFetch);
  await role('admin');
  await db.update(users).set({ superAdmin: true }).where(eq(users.id, userId));
  await db.update(sessions).set({ revokedAt: null });
  await db
    .update(workspaces)
    .set({ status: 'active' })
    .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
  await db.delete(providerCleanup);
  await db.delete(oauthIntents);
  await db.delete(schema.oauthApplications);
  await application();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

describe('destinationCallback', () => {
  it('exchanges through the provider transport of the persisted workspace and stages a sealed result', async () => {
    const state = await started();
    const location = await callback(state);
    expect(mockWorkspaceFetch).toHaveBeenCalledWith(
      db,
      DEFAULT_WORKSPACE_ID,
      'provider-oauth',
    );
    expect(mockProviderFetch).toHaveBeenCalledTimes(1);
    const [row] = await db.select().from(oauthIntents);
    if (row === undefined) throw new Error('no intent');
    expect(location).toBe(
      `/settings/connect?project=${projectId}&intent=${row.id}`,
    );
    expect(row.state).toBe('staged');
    expect(row.payload).not.toContain('hooks.slack.com');
    expect(openOAuthIntent(row, KEY)?.staged).toMatchObject({
      provider: 'slack',
      channelName: '#zuripay-alerts',
    });
  });

  it('sends one exchange when the same return arrives twice at once', async () => {
    const state = await started();
    await Promise.all([callback(state), callback(state)]);
    expect(mockProviderFetch).toHaveBeenCalledTimes(1);
    expect(await states()).toEqual(['staged']);
  });

  it.each([
    [
      'workspace membership removed before callback admission',
      async () => {
        await db
          .update(memberships)
          .set({ role: 'member' })
          .where(eq(memberships.userId, userId));
      },
    ],
    [
      'admin settings unhealthy',
      async () => {
        mockHealthy.mockResolvedValue(false);
        await Promise.resolve();
      },
    ],
    [
      'session revoked',
      async () => {
        await db.update(sessions).set({ revokedAt: new Date() });
      },
    ],
    ['demoted to member', () => role('member')],
    [
      'workspace suspended',
      async () => {
        await db
          .update(workspaces)
          .set({ status: 'suspended' })
          .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
      },
    ],
    [
      'another workspace selected',
      async () => {
        jar.set(WORKSPACE_COOKIE, OTHER);
        await Promise.resolve();
      },
    ],
    [
      'server address changed',
      async () => {
        mockConfig.mockReturnValue({ APP_URL: 'https://moved.example.test' });
        await Promise.resolve();
      },
    ],
    ['provider app replaced', application],
  ])('sends no exchange when %s', async (name, change) => {
    const state = await started();
    await change();
    const location = await callback(state);
    expect(mockProviderFetch, name).not.toHaveBeenCalled();
    expect(location).not.toContain('/settings/connect');
  });

  it('keeps an unknown exchange outcome as uncertain with its owner and one manual cleanup', async () => {
    mockProviderFetch.mockRejectedValue(new Error('socket hang up'));
    const state = await started();
    expect(await callback(state)).toContain('connect=uncertain');
    const [row] = await db.select().from(oauthIntents);
    expect(row?.state).toBe('uncertain');
    expect(row?.executionToken).not.toBeNull();
    await callback(state);
    expect(mockProviderFetch).toHaveBeenCalledTimes(1);
    expect(
      await db
        .select({
          sourceId: providerCleanup.sourceId,
          state: providerCleanup.state,
          payload: providerCleanup.payload,
          target: providerCleanup.target,
        })
        .from(providerCleanup),
    ).toEqual([
      { sourceId: row?.id, state: 'manual', payload: null, target: null },
    ]);
  });

  it('retries storing the same exchange result without a second exchange', async () => {
    const state = await started();
    await failIntentWrites("NEW.state = 'staged'", 1);
    try {
      expect(await callback(state)).toContain('/settings/connect');
      expect(mockProviderFetch).toHaveBeenCalledTimes(1);
      expect(await states()).toEqual(['staged']);
    } finally {
      await restoreIntentWrites();
    }
  });

  it('keeps a known grant for cleanup when it can never be staged', async () => {
    const state = await started();
    await failIntentWrites("NEW.state = 'staged'", 100);
    try {
      expect(await callback(state)).toContain('connect=uncertain');
      expect(mockProviderFetch).toHaveBeenCalledTimes(1);
      expect(await states()).toEqual(['uncertain']);
      const [record] = await db.select().from(providerCleanup);
      expect(record).toMatchObject({
        provider: 'slack',
        operation: 'slack-manual',
        target: 'Northwind HQ · #zuripay-alerts',
      });
      expect(record?.payload).not.toBeNull();
    } finally {
      await restoreIntentWrites();
    }
  });

  it('shows uncertain, not review, when the intent payload becomes unreadable during the exchange', async () => {
    const state = await started();
    mockProviderFetch.mockImplementation(async () => {
      await db
        .update(oauthIntents)
        .set({ payload: 'v2.invented.unreadable.payload' });
      return Response.json(slackReply);
    });
    expect(await callback(state)).toContain('connect=uncertain');
    expect(mockProviderFetch).toHaveBeenCalledTimes(1);
    const [row] = await db.select().from(oauthIntents);
    expect(row?.state).toBe('uncertain');
    expect(row?.executionToken).not.toBeNull();
    expect(await db.select().from(providerCleanup)).toEqual([
      expect.objectContaining({
        operation: 'slack-manual',
        target: 'Northwind HQ · #zuripay-alerts',
      }),
    ]);
  });

  it('keeps the exchanging owner and shows uncertain when nothing can be stored', async () => {
    const state = await started();
    await failIntentWrites('true', 100);
    try {
      expect(await callback(state)).toContain('connect=uncertain');
      expect(mockProviderFetch).toHaveBeenCalledTimes(1);
      const [row] = await db.select().from(oauthIntents);
      expect(row?.state).toBe('exchanging');
      expect(row?.executionToken).not.toBeNull();
      expect(await db.select().from(providerCleanup)).toEqual([]);
    } finally {
      await restoreIntentWrites();
    }
  });

  it('logs only a safe diagnostic when the handler fails', async () => {
    mockAccounts.mockReturnValueOnce({
      resolve: () => Promise.reject(new Error('invented-callback-sentinel')),
    });
    const state = await started();
    expect(await callback(state)).toBe(
      '/settings?section=routes&connect=failed',
    );
    expect(JSON.stringify(mockLog.mock.calls)).not.toContain(
      'invented-callback-sentinel',
    );
    expect(JSON.stringify(mockLog.mock.calls)).not.toContain(state);
  });
});

describe('returning from the provider', () => {
  const asDraft = (draft: boolean) =>
    db
      .update(schema.projects)
      .set({ draft })
      .where(eq(schema.projects.id, projectId));

  it('returns a reviewable grant to setup while the project is a draft', async () => {
    await asDraft(true);
    try {
      const location = await callback(await started());
      const [row] = await db.select().from(oauthIntents);
      expect(location).toBe(
        `/setup?step=routes&project=${projectId}&intent=${row?.id ?? ''}`,
      );
    } finally {
      await asDraft(false);
    }
  });

  it('returns a denied consent to setup while the project is a draft', async () => {
    await asDraft(true);
    try {
      expect(await callback(await started(), '&error=access_denied')).toBe(
        `/setup?step=routes&project=${projectId}&connect=denied`,
      );
    } finally {
      await asDraft(false);
    }
  });

  it('returns a denied consent to the project it started from in Settings', async () => {
    expect(await callback(await started(), '&error=access_denied')).toBe(
      `/settings?project=${projectId}&section=routes&connect=denied`,
    );
  });
});

describe('callback route', () => {
  it('answers with a clean, uncached, referrer-free 303', async () => {
    const state = await started();
    const response = await GET(
      new Request(
        `${APP_URL}/api/destinations/oauth/slack/callback?state=${state}&code=invented-code`,
      ),
      { params: Promise.resolve({ provider: 'slack' }) },
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('location')).toMatch(
      new RegExp(`^${APP_URL}/settings/connect\\?project=`),
    );
    expect(response.headers.get('location')).not.toContain(state);
  });
});
