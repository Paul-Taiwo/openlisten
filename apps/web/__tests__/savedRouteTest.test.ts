import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createAccounts,
  createDb,
  createRedis,
  encryptBound,
  loadBootstrapConfig,
  removeDestination,
  runMigrations,
  schema,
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
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { accountDigest } from '../../../packages/core/src/accounts/accountDigest.ts';
import { oauthApplicationContext } from '../../../packages/core/src/crypto/oauthApplicationContext.ts';
import { SESSION_COOKIE } from '../lib/constants.ts';
import { abandonDestinationAction } from '../lib/routes/actions/abandonDestinationAction.ts';
import { testSavedRouteAction } from '../lib/routes/actions/testSavedRouteAction.ts';
import { getAbandonReview } from '../lib/routes/queries/getAbandonReview.ts';
import { ownerContext } from './fakes/ownerContext.ts';
import type * as Constants from '../lib/constants.ts';

const {
  mockServerDb,
  mockAccounts,
  mockConfirm,
  mockLog,
  mockRedis,
  mockRefresh,
  jar,
  routeTestsKey,
} = vi.hoisted(() => ({
  mockServerDb: vi.fn(),
  mockAccounts: vi.fn(),
  mockConfirm: vi.fn((password: string) =>
    Promise.resolve(password === 'right'),
  ),
  mockLog: vi.fn(),
  mockRedis: vi.fn(),
  mockRefresh: vi.fn(),
  jar: new Map<string, string>(),
  routeTestsKey: `web:route-tests:saved:${globalThis.crypto.randomUUID()}`,
}));
const { mockWorkspaceFetch } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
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
vi.mock('../lib/constants.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Constants>()),
  ROUTE_TESTS_KEY: routeTestsKey,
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
vi.mock('../lib/server/serverRedis.ts', () => ({ serverRedis: mockRedis }));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ error: mockLog, info: vi.fn(), warn: vi.fn() }),
}));
vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation(actual.workspaceFetch);
  return { ...actual, workspaceFetch: mockWorkspaceFetch };
});
vi.mock('@openlisten/outputs', async (original) => ({
  ...(await original<typeof import('@openlisten/outputs')>()),
  refreshLinearGrant: mockRefresh,
}));

const {
  destinationAbandonments,
  destinationConnections,
  destinationRequests,
  memberships,
  oauthApplications,
  projects,
  routes,
  sessions,
  users,
} = schema;
const KEY = randomBytes(32).toString('base64');
const SENTINEL = 'sentinel-7f3a-sealed-parameter';
const { principal } = ownerContext;
if (principal.kind !== 'session')
  throw new Error('owner fake is not a session');
const credential = randomBytes(32).toString('base64url');
const redis = createRedis(loadBootstrapConfig(process.env).REDIS_URL);

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
let onResolve: (() => Promise<void>) | null = null;

async function connectedRoute(
  options: { accessExpiresAt?: Date; project?: string } = {},
) {
  const [existing] = await db
    .select({ id: oauthApplications.id })
    .from(oauthApplications)
    .where(eq(oauthApplications.provider, 'linear'));
  const appId = existing?.id ?? randomUUID();
  if (existing === undefined)
    await db.insert(oauthApplications).values({
      id: appId,
      provider: 'linear',
      generation: 1,
      enabled: true,
      secrets: encryptBound(
        JSON.stringify({ clientId: 'invented', clientSecret: 'invented' }),
        KEY,
        oauthApplicationContext('linear', appId),
      ),
    });
  const seeded = await seedLinearRoute(db, KEY, {
    workspaceId: DEFAULT_WORKSPACE_ID,
    projectId: options.project ?? projectId,
    applicationId: appId,
    accessExpiresAt:
      options.accessExpiresAt ?? new Date(Date.now() + 3_600_000),
  });
  return { ...seeded, appId };
}

const sends: string[] = [];
const ownedKeys = () => [
  routeTestsKey,
  `${routeTestsKey}:workspace:${DEFAULT_WORKSPACE_ID}`,
];

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db);
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  mockServerDb.mockReturnValue(db);
  mockRedis.mockReturnValue(redis);
  jar.set(SESSION_COOKIE, credential);
  const accounts = createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    now: () => new Date(),
    namespace: `test:web-saved-route:${randomBytes(8).toString('hex')}`,
  });
  mockAccounts.mockReturnValue(
    new Proxy(accounts, {
      get(target, property, receiver): unknown {
        if (property !== 'resolve') {
          const value: unknown = Reflect.get(target, property, receiver);
          return value;
        }
        return async (...args: Parameters<typeof accounts.resolve>) => {
          const resolved = await target.resolve(...args);
          if (onResolve !== null) await onResolve();
          return resolved;
        };
      },
    }),
  );
  await db.insert(users).values({
    id: principal.userId,
    email: 'owner@example.test',
    passwordHash: 'unused',
    superAdmin: true,
    passwordChangedAt: new Date(),
  });
  await db.insert(memberships).values({
    workspaceId: DEFAULT_WORKSPACE_ID,
    userId: principal.userId,
    role: 'owner',
  });
  await db.insert(sessions).values({
    id: principal.sessionId,
    userId: principal.userId,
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
});

beforeEach(async () => {
  vi.clearAllMocks();
  onResolve = null;
  sends.length = 0;
  await db
    .update(memberships)
    .set({ role: 'owner' })
    .where(eq(memberships.userId, principal.userId));
  await redis.del(...ownedKeys());
  await db
    .update(users)
    .set({ superAdmin: true })
    .where(eq(users.id, principal.userId));
  mockWorkspaceFetch.mockImplementation((store, workspaceId, purpose) => () => {
    sends.push(purpose);
    return Promise.resolve(
      new Response(JSON.stringify({ data: { team: { id: 'team-1' } } }), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });
});

afterEach(async () => {
  await db.delete(destinationRequests);
  await db.delete(routes);
  await db.delete(destinationConnections);
  await db.delete(oauthApplications);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await redis.del(...ownedKeys());
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

describe('testSavedRouteAction', () => {
  it('checks the saved team without a password, through request admission over the provider policy', async () => {
    const { routeId } = await connectedRoute();
    expect(await testSavedRouteAction(projectId, routeId)).toBe('ok');
    expect(sends).toEqual(['provider-oauth']);
    const [request] = await db.select().from(destinationRequests);
    expect(request).toMatchObject({
      operation: 'team-test',
      state: 'finished',
      result: { receipt: { outcome: 'ok', found: true } },
    });
  });

  it('refuses another project’s destination, and checks a saved manual one with the session through the credentialed policy', async () => {
    const { routeId } = await connectedRoute();
    const [other] = await db
      .insert(projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Elsewhere',
        description: 'Another project',
      })
      .returning({ id: projects.id });
    expect(await testSavedRouteAction(other?.id ?? '', routeId)).toBe(
      'unavailable',
    );
    await redis.del(...ownedKeys());
    const manualId = randomUUID();
    await db.insert(routes).values({
      id: manualId,
      projectId,
      match: {},
      outputType: 'linear',
      outputConfig: encryptBound(
        JSON.stringify({
          kind: 'linear',
          apiKey: 'lin_api_test',
          teamId: 'team-1',
        }),
        KEY,
        `openlisten:route:v2:${DEFAULT_WORKSPACE_ID}:${manualId}`,
      ),
    });
    expect(sends).toEqual([]);
    expect(await testSavedRouteAction(projectId, manualId)).toBe('ok');
    expect(sends).toEqual(['credentialed']);
    expect(await db.select().from(destinationRequests)).toEqual([]);
  });

  it('sends a real test message through a connected webhook destination', async () => {
    const { routeId } = await connectedRoute();
    await db
      .update(routes)
      .set({
        outputType: 'slack',
        outputConfig: encryptBound(
          JSON.stringify({
            kind: 'slack',
            webhookUrl: 'https://hooks.slack.com/services/T0/B0/invented',
          }),
          KEY,
          `openlisten:route:v2:${DEFAULT_WORKSPACE_ID}:${routeId}`,
        ),
      })
      .where(eq(routes.id, routeId));
    mockWorkspaceFetch.mockImplementation(
      (store, workspaceId, purpose) => () => {
        sends.push(purpose);
        return Promise.resolve(new Response('ok'));
      },
    );
    expect(await testSavedRouteAction(projectId, routeId)).toBe('ok');
    expect(sends).toEqual(['delivery']);
    expect(await db.select().from(destinationRequests)).toEqual([]);
  });

  it('sends no test through a connected webhook destination that needs reconnecting', async () => {
    const { routeId, connectionId } = await connectedRoute();
    await db
      .update(routes)
      .set({
        outputType: 'slack',
        outputConfig: encryptBound(
          JSON.stringify({
            kind: 'slack',
            webhookUrl: 'https://hooks.slack.com/services/T0/B0/invented',
          }),
          KEY,
          `openlisten:route:v2:${DEFAULT_WORKSPACE_ID}:${routeId}`,
        ),
      })
      .where(eq(routes.id, routeId));
    await db
      .update(destinationConnections)
      .set({ state: 'needs-reconnect' })
      .where(eq(destinationConnections.id, connectionId));
    expect(await testSavedRouteAction(projectId, routeId)).toBe('unavailable');
    expect(sends).toEqual([]);
  });

  it('sends nothing while admission is closed or another request is open', async () => {
    const closed = await connectedRoute();
    await db
      .update(destinationConnections)
      .set({ admissionClosedAt: new Date(), admissionClosedRevision: 1 })
      .where(eq(destinationConnections.id, closed.connectionId));
    expect(await testSavedRouteAction(projectId, closed.routeId)).toBe(
      'unavailable',
    );
    await db.delete(routes);
    await db.delete(destinationConnections);
    await db.delete(oauthApplications);
    await redis.del(...ownedKeys());
    const busy = await connectedRoute();
    await db.insert(destinationRequests).values({
      owner: randomUUID(),
      connectionId: busy.connectionId,
      projectId,
      routeId: busy.routeId,
      generation: 1,
      connectionRevision: 1,
      applicationId: busy.appId,
      operation: 'issue-create',
      issueId: randomUUID(),
      state: 'uncertain',
      admittedAt: new Date(Date.now() - 60_000),
      deadlineAt: new Date(Date.now() - 30_000),
      result: {
        receipt: { version: 1, operation: 'issue-create', outcome: 'unknown' },
        accounting: 'none',
      },
    });
    expect(await testSavedRouteAction(projectId, busy.routeId)).toBe('busy');
    expect(sends).toEqual([]);
  });

  it('refreshes and sends nothing when workspace management authority is removed before the resolver runs', async () => {
    const { routeId } = await connectedRoute({
      accessExpiresAt: new Date(Date.now() + 60_000),
    });
    await db
      .update(memberships)
      .set({ role: 'member' })
      .where(eq(memberships.userId, principal.userId));
    expect(await testSavedRouteAction(projectId, routeId)).toBe('unavailable');
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(sends).toEqual([]);
  });

  it('cannot use a prepared token after workspace management authority is removed before admission', async () => {
    const { routeId } = await connectedRoute();
    let resolved = 0;
    onResolve = async () => {
      resolved += 1;
      if (resolved === 1)
        await db
          .update(memberships)
          .set({ role: 'member' })
          .where(eq(memberships.userId, principal.userId));
    };
    expect(await testSavedRouteAction(projectId, routeId)).toBe('unavailable');
    expect(sends).toEqual([]);
    expect(await db.select().from(destinationRequests)).toEqual([]);
  });

  it('contains a resolver storage failure, logs no detail and keeps the refresh claim blocking', async () => {
    const { routeId, connectionId } = await connectedRoute({
      accessExpiresAt: new Date(Date.now() + 60_000),
    });
    mockRefresh.mockResolvedValue({
      kind: 'granted',
      accessToken: 'invented-new-access',
      refreshToken: 'invented-new-refresh',
      expiresInSeconds: 86_399,
      scopes: ['read', 'issues:create'],
    });
    let resolved = 0;
    onResolve = () => {
      resolved += 1;
      return resolved > 1
        ? Promise.reject(new Error(`insert failed: ${SENTINEL}`))
        : Promise.resolve();
    };
    expect(await testSavedRouteAction(projectId, routeId)).toBe('failed');
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(sends).toEqual([]);
    expect(mockLog).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(mockLog.mock.calls);
    expect(logged).not.toContain(SENTINEL);
    expect(logged).not.toContain('invented');
    const [connection] = await db
      .select()
      .from(destinationConnections)
      .where(eq(destinationConnections.id, connectionId));
    expect(connection?.refreshState).toBe('running');
  });
});

describe('Disconnect anyway', () => {
  const close = (routeId: string) =>
    db.transaction((tx) =>
      removeDestination(tx, KEY, {
        routeId,
        projectId,
        workspaceId: DEFAULT_WORKSPACE_ID,
        actorId: principal.userId,
        now: new Date(),
        authorizeConnected: () => Promise.resolve(true),
      }),
    );
  async function unresolved(
    state: 'running' | 'uncertain',
    due: boolean,
    operation: 'issue-create' | 'team-test' = 'issue-create',
  ) {
    const route = await connectedRoute();
    const deadlineAt = new Date(Date.now() + (due ? -1000 : 60_000));
    const [row] = await db
      .insert(destinationRequests)
      .values({
        owner: randomUUID(),
        connectionId: route.connectionId,
        projectId,
        routeId: route.routeId,
        generation: 1,
        connectionRevision: 1,
        applicationId: route.appId,
        operation,
        issueId: operation === 'team-test' ? null : randomUUID(),
        state,
        admittedAt: new Date(deadlineAt.getTime() - 15_000),
        deadlineAt,
        result:
          state === 'running'
            ? null
            : {
                receipt:
                  operation === 'team-test'
                    ? {
                        version: 1,
                        operation,
                        outcome: 'read-failed',
                        status: null,
                      }
                    : { version: 1, operation, outcome: 'unknown' },
                accounting: 'none',
              },
      })
      .returning();
    if (row === undefined) throw new Error('no request');
    return { ...route, request: row };
  }
  afterEach(async () => {
    await db.delete(destinationAbandonments);
    await db.delete(schema.providerCleanup);
    await db.delete(schema.securityEvents);
  });

  it('reviews only a closed destination with unresolved work, exposing safe references', async () => {
    const open = await unresolved('uncertain', true);
    expect(
      await getAbandonReview(ownerContext, projectId, open.routeId),
    ).toBeNull();
    expect(await close(open.routeId)).toBe('needs-resolution');
    const review = await getAbandonReview(
      ownerContext,
      projectId,
      open.routeId,
    );
    expect(review).toEqual({
      routeId: open.routeId,
      name: null,
      projectName: 'Zuripay',
      account: 'Northwind',
      target: 'Payments',
      kind: 'request',
      reference: {
        requestId: open.request.id,
        issueId: open.request.issueId,
      },
    });
    expect(JSON.stringify(review)).not.toContain(open.request.owner);
    const busy = await unresolved('running', false);
    expect(await close(busy.routeId)).toBe('busy');
    expect(
      await getAbandonReview(ownerContext, projectId, busy.routeId),
    ).toBeNull();
    expect(
      await getAbandonReview(ownerContext, randomUUID(), open.routeId),
    ).toBeNull();
  });

  it('marks an overdue read-only check as a check, not issue work', async () => {
    const check = await unresolved('running', true, 'team-test');
    expect(await close(check.routeId)).toBe('needs-resolution');
    const review = await getAbandonReview(
      ownerContext,
      projectId,
      check.routeId,
    );
    expect(review).toMatchObject({
      kind: 'check',
      reference: { requestId: check.request.id, issueId: null },
    });
    expect(JSON.stringify(review)).not.toContain(check.request.owner);
  });

  it('refuses without acknowledgement, password, closure or unresolved work, writing nothing', async () => {
    const target = await unresolved('uncertain', true);
    expect(
      await abandonDestinationAction(projectId, target.routeId, 'right', false),
    ).toBe('invalid');
    expect(
      await abandonDestinationAction(projectId, target.routeId, 'right', true),
    ).toBe('not-closed');
    await close(target.routeId);
    expect(
      await abandonDestinationAction(projectId, target.routeId, 'wrong', true),
    ).toBe('password');
    const busy = await unresolved('running', false);
    await close(busy.routeId);
    expect(
      await abandonDestinationAction(projectId, busy.routeId, 'right', true),
    ).toBe('not-unresolved');
    expect(await db.select().from(destinationAbandonments)).toEqual([]);
    expect(
      await db.select().from(routes).where(eq(routes.id, target.routeId)),
    ).toHaveLength(1);
  });

  it('abandons with server-derived actor and keeps the request untouched', async () => {
    const target = await unresolved('uncertain', true);
    await close(target.routeId);
    expect(
      await abandonDestinationAction(projectId, target.routeId, 'right', true),
    ).toBe('ok');
    const [evidence] = await db.select().from(destinationAbandonments);
    expect(evidence).toMatchObject({
      actorUserId: principal.userId,
      requestId: target.request.id,
    });
    expect(
      await db.select().from(routes).where(eq(routes.id, target.routeId)),
    ).toEqual([]);
    const [kept] = await db
      .select()
      .from(destinationRequests)
      .where(eq(destinationRequests.id, target.request.id));
    expect(kept).toMatchObject({
      state: 'uncertain',
      owner: target.request.owner,
    });
  });

  it('writes nothing when workspace management authority is removed after the password check', async () => {
    const target = await unresolved('uncertain', true);
    await close(target.routeId);
    await db
      .update(memberships)
      .set({ role: 'member' })
      .where(eq(memberships.userId, principal.userId));
    expect(
      await abandonDestinationAction(projectId, target.routeId, 'right', true),
    ).toBe('failed');
    expect(await db.select().from(destinationAbandonments)).toEqual([]);
    expect(
      await db.select().from(routes).where(eq(routes.id, target.routeId)),
    ).toHaveLength(1);
  });

  it('fails closed on an unreadable sign-in, and logs no detail when the transaction fails', async () => {
    const target = await unresolved('uncertain', true);
    await close(target.routeId);
    await db
      .update(destinationConnections)
      .set({ credentials: 'v2.not.sealed' })
      .where(eq(destinationConnections.id, target.connectionId));
    expect(
      await abandonDestinationAction(projectId, target.routeId, 'right', true),
    ).toBe('unreadable');
    expect(await db.select().from(destinationAbandonments)).toEqual([]);
    const second = await unresolved('uncertain', true);
    await close(second.routeId);
    onResolve = () => Promise.reject(new Error(`lock lost: ${SENTINEL}`));
    expect(
      await abandonDestinationAction(projectId, second.routeId, 'right', true),
    ).toBe('failed');
    expect(mockLog).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mockLog.mock.calls)).not.toContain(SENTINEL);
    expect(await db.select().from(destinationAbandonments)).toEqual([]);
  });
});
