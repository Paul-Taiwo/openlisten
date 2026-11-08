import { randomBytes } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  claimDestinationCallback,
  createAccounts,
  createDb,
  createRedis,
  decryptBound,
  finishDestinationExchange,
  loadBootstrapConfig,
  routeContext,
  runMigrations,
  saveOAuthApplication,
  schema,
  startDestinationConnect,
  type OAuthProvider,
  type StagedConnection,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  seedLinearRoute,
  testPasswordHasher,
} from '@openlisten/core/testing';
import { eq } from 'drizzle-orm';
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
import { SESSION_COOKIE } from '../lib/constants.ts';
import { activateConnectAction } from '../lib/oauth/actions/activateConnectAction.ts';
import { callbackUrl } from '../lib/oauth/callbackUrl.ts';
import { cancelConnectAction } from '../lib/oauth/actions/cancelConnectAction.ts';
import { loadLinearTeamsAction } from '../lib/oauth/actions/loadLinearTeamsAction.ts';
import { getStagedConnect } from '../lib/oauth/queries/getStagedConnect.ts';
import { saveRouteAction } from '../lib/routes/actions/saveRouteAction.ts';
import { ownerContext } from './fakes/ownerContext.ts';
import {
  ROUTES_PER_PROJECT_MAX,
  addRoute,
  type OutputPatch,
} from '@openlisten/outputs';
import type * as Constants from '../lib/constants.ts';

const {
  mockServerDb,
  mockAccounts,
  mockConfirm,
  mockLog,
  mockListTeams,
  mockGate,
  jar,
} = vi.hoisted(() => ({
  mockServerDb: vi.fn(),
  mockGate: [] as OAuthProvider[],
  mockListTeams:
    vi.fn<
      (
        authorization: string,
        after: string | null,
        options: { timeoutMs: number },
      ) => Promise<unknown>
    >(),
  mockAccounts: vi.fn(),
  jar: new Map<string, string>(),
  mockConfirm: vi.fn((password: string) =>
    Promise.resolve(password === 'right'),
  ),
  mockLog: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/constants.ts', async (importOriginal) => {
  const original = await importOriginal<typeof Constants>();
  mockGate.push(...original.CONNECT_ACTIVATION_PROVIDERS);
  return { ...original, CONNECT_ACTIVATION_PROVIDERS: mockGate };
});
vi.mock('@openlisten/outputs', async (original) => ({
  ...(await original<typeof import('@openlisten/outputs')>()),
  listLinearTeams: mockListTeams,
}));
vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => {
        const value = jar.get(name);
        return value === undefined ? undefined : { value };
      },
    }),
}));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/auth/actionScope.ts', () => import('./fakes/actionScope.ts'));
vi.mock('../lib/auth/stepUpGate.ts', async () => ({
  stepUpGate: (await import('./fakes/stepUpGate.ts')).fakeStepUpGate(
    mockConfirm,
  ),
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => loadBootstrapConfig(process.env),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ error: mockLog, info: vi.fn(), warn: vi.fn() }),
}));

const {
  destinationConnections,
  memberships,
  oauthApplications,
  oauthIntents,
  projects,
  providerCleanup,
  routes,
  sessions,
  users,
} = schema;
const KEY = randomBytes(32).toString('base64');
const APP_URL = 'https://listen.example.test';
const allow = () => Promise.resolve(true);
const ROUTE = { name: 'Alerts', match: { minRelevance: 80 }, briefs: true };
const LINEAR_GRANT = {
  provider: 'linear' as const,
  accessToken: 'invented-access',
  refreshToken: 'invented-refresh',
  accessExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopes: ['read', 'issues:create'],
};
const UNLOADED: StagedConnection = { ...LINEAR_GRANT, teams: null };
const STAGED: Record<OAuthProvider, StagedConnection> = {
  slack: {
    provider: 'slack',
    webhookUrl: 'https://hooks.slack.com/services/T1/B1/invented',
    channelId: 'C1',
    channelName: '#zuripay-alerts',
    teamId: 'T1',
    teamName: 'Northwind HQ',
    configurationUrl: null,
  },
  discord: {
    provider: 'discord',
    webhookUrl: 'https://discord.com/api/webhooks/1234/invented-token',
    webhookId: '1234',
    webhookToken: 'invented-token',
    channelId: '55',
    guildId: '66',
    name: 'Openlisten',
  },
  linear: {
    ...LINEAR_GRANT,
    teams: {
      organizationId: 'org-1',
      organizationName: 'Northwind',
      teams: [{ id: 'team-1', name: 'Payments' }],
      next: null,
      loadedAt: new Date().toISOString(),
    },
  },
};
const { principal } = ownerContext;
if (principal.kind !== 'session')
  throw new Error('owner fake is not a session');
const { userId: actorId, sessionId } = principal;

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
const credential = randomBytes(32).toString('base64url');
const redis = createRedis(loadBootstrapConfig(process.env).REDIS_URL);

async function staged(
  provider: OAuthProvider,
  result: StagedConnection = STAGED[provider],
) {
  const env = { ...process.env, ENCRYPTION_KEY: KEY };
  const start = await startDestinationConnect(db, env, {
    provider,
    projectId,
    actorId,
    sessionId,
    redirectUri: callbackUrl(provider, APP_URL) ?? '',
    now: new Date(),
    authorize: allow,
  });
  if (start.status !== 'started') throw new Error(start.status);
  const claim = await claimDestinationCallback(db, env, {
    provider,
    state: new URL(start.url).searchParams.get('state') ?? '',
    actorId,
    sessionId,
    issuer: 'https://discord.com',
    redirectUri: callbackUrl(provider, APP_URL) ?? '',
    selectedWorkspaceId: DEFAULT_WORKSPACE_ID,
    denied: false,
    now: new Date(),
    authorize: allow,
  });
  if (claim.status !== 'claimed') throw new Error(claim.status);
  await finishDestinationExchange(db, env, {
    intentId: claim.claim.intentId,
    executionToken: claim.claim.executionToken,
    result: { kind: 'staged', staged: result },
    now: new Date(),
  });
  const [row] = await db
    .select()
    .from(oauthIntents)
    .where(eq(oauthIntents.id, claim.claim.intentId));
  if (row === undefined) throw new Error('no intent');
  return row;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db);
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  vi.stubEnv('APP_URL', APP_URL);
  mockServerDb.mockReturnValue(db);
  jar.set(SESSION_COOKIE, credential);
  mockAccounts.mockReturnValue(
    createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      now: () => new Date(),
      namespace: `test:web-connect-activate:${randomBytes(8).toString('hex')}`,
    }),
  );
  await db.insert(users).values({
    id: actorId,
    email: 'owner@example.test',
    passwordHash: 'unused',
    superAdmin: true,
    passwordChangedAt: new Date(),
  });
  await db.insert(memberships).values({
    workspaceId: DEFAULT_WORKSPACE_ID,
    userId: actorId,
    role: 'owner',
  });
  await db.insert(sessions).values({
    id: sessionId,
    userId: actorId,
    tokenDigest: accountDigest(credential),
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Zuripay',
    })
    .returning({ id: projects.id });
  projectId = project?.id ?? '';
  for (const provider of ['slack', 'discord', 'linear'] as OAuthProvider[])
    await saveOAuthApplication(
      db,
      { ...process.env, ENCRYPTION_KEY: KEY },
      {
        provider,
        applicationId: null,
        revision: null,
        clientId: `${provider}-client`,
        clientSecret: `${provider}-secret`,
        enabled: true,
      },
      {
        acknowledged: false,
        actorUserId: actorId,
        now: new Date(),
        authorize: allow,
      },
    );
});

beforeEach(async () => {
  vi.clearAllMocks();
  await db.update(users).set({ superAdmin: true }).where(eq(users.id, actorId));
  await db
    .update(memberships)
    .set({ role: 'owner' })
    .where(eq(memberships.userId, actorId));
  await db.delete(routes);
  await db.delete(providerCleanup);
  await db.delete(destinationConnections);
  await db.delete(oauthIntents);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

describe('activateConnectAction', () => {
  it('saves the destination with its reserved id, linked to a new connection', async () => {
    const intent = await staged('slack');
    expect(await activateConnectAction(projectId, intent.id, null, ROUTE)).toBe(
      'ok',
    );
    const [route] = await db.select().from(routes);
    const [connection] = await db.select().from(destinationConnections);
    if (route === undefined || connection === undefined)
      throw new Error('nothing saved');
    expect(route).toMatchObject({
      id: intent.routeId,
      connectionId: connection.id,
      name: 'Alerts',
      match: { minRelevance: 80 },
      briefs: true,
      outputType: 'slack',
    });
    expect(
      JSON.parse(
        decryptBound(
          route.outputConfig,
          KEY,
          routeContext(DEFAULT_WORKSPACE_ID, route.id),
        ),
      ),
    ).toEqual({
      kind: 'slack',
      webhookUrl: 'https://hooks.slack.com/services/T1/B1/invented',
    });
    expect(await activateConnectAction(projectId, intent.id, null, ROUTE)).toBe(
      'missing',
    );
  });

  it('saves on a project still in setup only when the caller says it is a draft', async () => {
    await db
      .update(projects)
      .set({ draft: true })
      .where(eq(projects.id, projectId));
    try {
      const intent = await staged('slack');
      expect(
        await activateConnectAction(projectId, intent.id, null, ROUTE),
      ).toBe('failed');
      expect(await db.select().from(routes)).toEqual([]);
      expect(
        await activateConnectAction(projectId, intent.id, null, ROUTE, true),
      ).toBe('ok');
      expect(
        (await db.select({ id: routes.id }).from(routes)).map(({ id }) => id),
      ).toEqual([intent.routeId]);
    } finally {
      await db
        .update(projects)
        .set({ draft: false })
        .where(eq(projects.id, projectId));
    }
  });

  it('refuses a live project when the caller says it is a draft', async () => {
    const intent = await staged('slack');
    expect(
      await activateConnectAction(projectId, intent.id, null, ROUTE, true),
    ).toBe('failed');
    expect(await db.select().from(routes)).toEqual([]);
  });

  it('refuses a staged grant for a provider outside the server allowlist', async () => {
    const intent = await staged('linear');
    const enabled = [...mockGate];
    mockGate.splice(mockGate.indexOf('linear'), 1);
    const outcome = await activateConnectAction(
      projectId,
      intent.id,
      'team-1',
      ROUTE,
    ).finally(() => mockGate.splice(0, mockGate.length, ...enabled));
    expect(outcome).toBe('unavailable');
    expect(await db.select().from(routes)).toEqual([]);
    expect(await db.select().from(destinationConnections)).toEqual([]);
    const [row] = await db.select().from(oauthIntents);
    expect(row?.state).toBe('staged');
  });

  it('saves nothing when workspace management authority is removed before activation', async () => {
    const intent = await staged('slack');
    await db
      .update(memberships)
      .set({ role: 'member' })
      .where(eq(memberships.userId, actorId));
    expect(await activateConnectAction(projectId, intent.id, null, ROUTE)).toBe(
      'failed',
    );
    expect(await db.select().from(routes)).toEqual([]);
    expect(await db.select().from(destinationConnections)).toEqual([]);
  });

  it('refuses a destination past the project limit and keeps the review staged', async () => {
    for (let index = 0; index < ROUTES_PER_PROJECT_MAX; index += 1)
      await db.transaction((tx) =>
        addRoute(tx, KEY, {
          projectId,
          match: {},
          output: {
            kind: 'slack',
            webhookUrl: 'https://hooks.slack.com/services/T1/B2/invented',
          },
        }),
      );
    const intent = await staged('slack');
    expect(await activateConnectAction(projectId, intent.id, null, ROUTE)).toBe(
      'full',
    );
    expect(await db.select().from(routes)).toHaveLength(ROUTES_PER_PROJECT_MAX);
    expect(await db.select().from(destinationConnections)).toEqual([]);
    const [row] = await db
      .select({ state: oauthIntents.state })
      .from(oauthIntents)
      .where(eq(oauthIntents.id, intent.id));
    expect(row?.state).toBe('staged');
  });

  it('refuses invalid destination details before any database work', async () => {
    const intent = await staged('slack');
    mockServerDb.mockClear();
    expect(
      await activateConnectAction(projectId, intent.id, null, {
        ...ROUTE,
        name: 'x'.repeat(500),
      }),
    ).toBe('invalid');
    expect(mockServerDb).not.toHaveBeenCalled();
  });
});

describe('loadLinearTeamsAction', () => {
  const organization = { id: 'org-1', name: 'Northwind' };

  it('loads teams with the staged Bearer token through the provider transport, for the review to show', async () => {
    const intent = await staged('linear', UNLOADED);
    mockListTeams.mockResolvedValueOnce({
      organization,
      teams: [{ id: 'team-1', name: 'Payments' }],
      next: 'cursor-1',
    });
    expect(await loadLinearTeamsAction(projectId, intent.id, false)).toBe('ok');
    const [authorization, after, options] = mockListTeams.mock.calls[0] ?? [];
    expect([authorization, after]).toEqual(['Bearer invented-access', null]);
    expect(options?.timeoutMs).toBeGreaterThan(0);
    expect(
      await getStagedConnect(ownerContext, projectId, intent.id),
    ).toMatchObject({
      account: 'Northwind',
      linearTeams: {
        teams: [{ id: 'team-1', name: 'Payments' }],
        more: true,
        fresh: true,
      },
    });
  });

  it('keeps the staged grant and logs no provider text when Linear fails', async () => {
    const intent = await staged('linear', UNLOADED);
    mockListTeams.mockRejectedValueOnce(new Error('invented provider text'));
    expect(await loadLinearTeamsAction(projectId, intent.id, false)).toBe(
      'failed',
    );
    expect(JSON.stringify(mockLog.mock.calls)).not.toContain(
      'invented provider text',
    );
    const [row] = await db.select().from(oauthIntents);
    expect(row?.payload).toBe(intent.payload);
  });

  it('refuses another project’s review without calling Linear', async () => {
    const intent = await staged('linear', UNLOADED);
    const [other] = await db
      .insert(projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Other',
        description: 'Other',
      })
      .returning({ id: projects.id });
    expect(await loadLinearTeamsAction(other?.id ?? '', intent.id, false)).toBe(
      'missing',
    );
    expect(mockListTeams).not.toHaveBeenCalled();
  });
});

describe('cancelConnectAction', () => {
  it('cancels a review and queues removal of the Discord webhook it created', async () => {
    const intent = await staged('discord');
    expect(await cancelConnectAction(projectId, intent.id)).toBe('ok');
    const [cleanup] = await db.select().from(providerCleanup);
    expect(cleanup).toMatchObject({
      operation: 'discord-webhook-delete',
      state: 'pending',
    });
    expect(await cancelConnectAction(projectId, intent.id)).toBe('missing');
    expect(await db.select().from(oauthApplications)).toHaveLength(3);
  });

  it('cancels nothing after a demotion', async () => {
    const intent = await staged('discord');
    await db
      .update(memberships)
      .set({ role: 'member' })
      .where(eq(memberships.userId, actorId));
    expect(await cancelConnectAction(projectId, intent.id)).toBe('failed');
    expect(await db.select().from(providerCleanup)).toEqual([]);
  });
});

describe('editing and removing a connected destination', () => {
  async function activated() {
    const intent = await staged('discord');
    expect(await activateConnectAction(projectId, intent.id, null, ROUTE)).toBe(
      'ok',
    );
    return intent.routeId;
  }

  it('refuses a new webhook or kind but keeps name and filters editable', async () => {
    const routeId = await activated();
    const update = (output: OutputPatch, name = 'Alerts') =>
      saveRouteAction(
        projectId,
        {
          op: 'update',
          id: routeId,
          name,
          match: { minRelevance: 80 },
          briefs: true,
          output,
        },
        'right',
      );
    expect(
      await update({
        kind: 'discord',
        webhookUrl: 'https://discord.com/api/webhooks/9/someone-else',
      }),
    ).toBe('invalid');
    expect(
      await update({
        kind: 'slack',
        webhookUrl: 'https://hooks.slack.com/services/x',
      }),
    ).toBe('invalid');
    expect(await update({ kind: 'discord', webhookUrl: '' }, 'Renamed')).toBe(
      'ok',
    );
    const [route] = await db.select().from(routes);
    expect(route).toMatchObject({ name: 'Renamed', outputType: 'discord' });
  });

  it('disconnects on removal and queues deletion of the webhook it created', async () => {
    const routeId = await activated();
    expect(
      await saveRouteAction(projectId, { op: 'remove', id: routeId }, 'right'),
    ).toBe('ok');
    expect(await db.select().from(routes)).toEqual([]);
    const [connection] = await db.select().from(destinationConnections);
    expect(connection?.state).toBe('disconnected');
    const [cleanup] = await db.select().from(providerCleanup);
    expect(cleanup).toMatchObject({
      sourceKind: 'connection',
      operation: 'discord-webhook-delete',
      state: 'pending',
    });
  });
});

describe('disconnecting needs live workspace authority', () => {
  it('writes no closure, deletion or cleanup when workspace management authority is removed after admission', async () => {
    const intent = await staged('discord');
    expect(await activateConnectAction(projectId, intent.id, null, ROUTE)).toBe(
      'ok',
    );
    const [linearApp] = await db
      .select({ id: oauthApplications.id })
      .from(oauthApplications)
      .where(eq(oauthApplications.provider, 'linear'));
    const linear = await seedLinearRoute(db, KEY, {
      workspaceId: DEFAULT_WORKSPACE_ID,
      projectId,
      applicationId: linearApp?.id ?? '',
      accessExpiresAt: new Date(Date.now() + 3_600_000),
    });
    for (const routeId of [intent.routeId, linear.routeId]) {
      await db
        .update(memberships)
        .set({ role: 'member' })
        .where(eq(memberships.userId, actorId));
      expect(
        await saveRouteAction(projectId, { op: 'remove', id: routeId }, null),
      ).toBe('failed');
      await db
        .update(memberships)
        .set({ role: 'owner' })
        .where(eq(memberships.userId, actorId));
      expect(
        await db.select().from(routes).where(eq(routes.id, routeId)),
      ).toHaveLength(1);
    }
    const connections = await db.select().from(destinationConnections);
    expect(connections.every((row) => row.state === 'active')).toBe(true);
    expect(connections.every((row) => row.admissionClosedAt === null)).toBe(
      true,
    );
    expect(await db.select().from(providerCleanup)).toEqual([]);
  });
});
