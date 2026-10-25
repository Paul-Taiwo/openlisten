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
import { ownerContext } from './fakes/ownerContext.ts';
import { getRoutes } from '../lib/routes/queries/getRoutes.ts';

const { mockServerDb, mockAccounts, mockConfirm, mockLog, mockListTeams, jar } =
  vi.hoisted(() => ({
    mockServerDb: vi.fn(),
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

describe('activation candidate with Linear enabled', () => {
  const freshTeams = () => ({
    ...LINEAR_GRANT,
    teams: {
      organizationId: 'org-1',
      organizationName: 'Northwind',
      teams: [{ id: 'team-1', name: 'Payments' }],
      next: null,
      loadedAt: new Date().toISOString(),
    },
  });
  const linearApp = async () => {
    const [app] = await db
      .select()
      .from(oauthApplications)
      .where(eq(oauthApplications.provider, 'linear'));
    if (app === undefined) throw new Error('no linear app');
    return app;
  };
  const nothingSaved = async () => {
    expect(await db.select().from(routes)).toEqual([]);
    expect(await db.select().from(destinationConnections)).toEqual([]);
  };

  it('saves a Linear destination bound to its connection and sealed team, never with briefs', async () => {
    const intent = await staged('linear', freshTeams());
    expect(
      await activateConnectAction(
        projectId,
        intent.id,
        'team-1',
        { ...ROUTE, briefs: true },
        'right',
      ),
    ).toBe('ok');
    const [route] = await db.select().from(routes);
    const [connection] = await db.select().from(destinationConnections);
    if (route === undefined || connection === undefined)
      throw new Error('nothing saved');
    expect(route).toMatchObject({
      id: intent.routeId,
      outputType: 'linear',
      connectionId: connection.id,
      briefs: false,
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
      kind: 'linear',
      teamId: 'team-1',
      connectionId: connection.id,
    });
    expect(connection).toMatchObject({
      provider: 'linear',
      state: 'active',
      generation: 1,
      refreshState: 'idle',
    });
    expect(connection.credentials).not.toBeNull();
  });

  it('refuses a disabled, credential-marked, unreadable or replaced app', async () => {
    const app = await linearApp();
    const cases: [string, () => Promise<unknown>][] = [
      [
        'disabled',
        () =>
          db
            .update(oauthApplications)
            .set({ enabled: false })
            .where(eq(oauthApplications.id, app.id)),
      ],
      [
        'marked',
        () =>
          db
            .update(oauthApplications)
            .set({
              credentialErrorRevision: app.revision,
              credentialErrorAt: new Date(),
            })
            .where(eq(oauthApplications.id, app.id)),
      ],
      [
        'unreadable',
        () =>
          db
            .update(oauthApplications)
            .set({ secrets: 'v2.not.sealed' })
            .where(eq(oauthApplications.id, app.id)),
      ],
      [
        'replaced',
        () =>
          db
            .update(oauthApplications)
            .set({ revision: app.revision + 1 })
            .where(eq(oauthApplications.id, app.id)),
      ],
    ];
    for (const [, change] of cases) {
      const intent = await staged('linear', freshTeams());
      await change();
      expect(
        await activateConnectAction(
          projectId,
          intent.id,
          'team-1',
          ROUTE,
          'right',
        ),
      ).toBe('unavailable');
      await nothingSaved();
      await db
        .update(oauthApplications)
        .set({
          enabled: app.enabled,
          credentialErrorRevision: null,
          credentialErrorAt: null,
          secrets: app.secrets,
          revision: app.revision,
        })
        .where(eq(oauthApplications.id, app.id));
    }
  });

  it('refuses a changed redirect, a stale list, a forged team and an expired grant', async () => {
    const moved = await staged('linear', freshTeams());
    vi.stubEnv('APP_URL', 'https://elsewhere.example.test');
    expect(
      await activateConnectAction(
        projectId,
        moved.id,
        'team-1',
        ROUTE,
        'right',
      ),
    ).toBe('changed');
    vi.stubEnv('APP_URL', APP_URL);
    const stale = await staged('linear', {
      ...freshTeams(),
      teams: {
        ...freshTeams().teams,
        loadedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      },
    });
    expect(
      await activateConnectAction(
        projectId,
        stale.id,
        'team-1',
        ROUTE,
        'right',
      ),
    ).toBe('stale-teams');
    const forged = await staged('linear', freshTeams());
    expect(
      await activateConnectAction(
        projectId,
        forged.id,
        'team-9',
        ROUTE,
        'right',
      ),
    ).toBe('changed');
    const expired = await staged('linear', {
      ...freshTeams(),
      accessExpiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    expect(
      await activateConnectAction(
        projectId,
        expired.id,
        'team-1',
        ROUTE,
        'right',
      ),
    ).toBe('missing');
    await nothingSaved();
  });

  it('keeps pre-M9 Connect super-admin-only and rechecks it inside the save', async () => {
    const intent = await staged('linear', freshTeams());
    mockConfirm.mockImplementationOnce(async () => {
      await db
        .update(users)
        .set({ superAdmin: false })
        .where(eq(users.id, actorId));
      return true;
    });
    expect(
      await activateConnectAction(
        projectId,
        intent.id,
        'team-1',
        ROUTE,
        'right',
      ),
    ).toBe('failed');
    await nothingSaved();
  });

  it('offers the Linear Connect card under the same app rules as Slack and Discord', async () => {
    const cards = async () =>
      (await getRoutes(ownerContext, { id: projectId, packs: [] })).connect;
    expect(
      (await cards()).find((card) => card.provider === 'linear')?.availability,
    ).toBe('ready');
    const app = await linearApp();
    await db
      .update(oauthApplications)
      .set({ enabled: false })
      .where(eq(oauthApplications.id, app.id));
    expect(
      (await cards()).find((card) => card.provider === 'linear')?.availability,
    ).toBe('app-attention');
    await db
      .update(oauthApplications)
      .set({ enabled: true })
      .where(eq(oauthApplications.id, app.id));
  });
});
