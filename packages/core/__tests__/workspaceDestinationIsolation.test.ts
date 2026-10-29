import { randomBytes, randomUUID } from 'node:crypto';

import { and, asc, eq, sql } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { authorizeWorkspace } from '../src/accounts/authorizeWorkspace.ts';
import {
  DESTINATION_CREDENTIALS_PURPOSE,
  MILLISECONDS_PER_SECOND,
} from '../src/constants.ts';
import { destinationCredentialsContext } from '../src/crypto/destinationCredentialsContext.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { oauthApplicationContext } from '../src/crypto/oauthApplicationContext.ts';
import { openBound } from '../src/crypto/openBound.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  destinationAbandonments,
  destinationConnections,
  destinationRequests,
  memberships,
  oauthApplications,
  projects,
  providerCleanup,
  routes,
  sessions,
  users,
  workspaces,
} from '../src/db/schema.ts';
import { abandonDestination } from '../src/oauth/abandonDestination.ts';
import { admitLinearRequest } from '../src/oauth/admitLinearRequest.ts';
import { connectedLinearBinding } from '../src/oauth/connectedLinearBinding.ts';
import { finishLinearRequest } from '../src/oauth/finishLinearRequest.ts';
import { removeDestination } from '../src/oauth/removeDestination.ts';
import { resolveLinearAccess } from '../src/oauth/resolveLinearAccess.ts';
import { linearCredentialsSchema } from '../src/schemas.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { seedLinearRoute } from '../src/testing/seedLinearRoute.ts';
import type {
  Db,
  DbTransaction,
  LinearRefreshGrant,
  LinearFinish,
  LinearReceipt,
  LinearRefreshOutcome,
  LinearRequestOperation,
  SessionPrincipal,
} from '../src/types.ts';

const { mockTenancyEnabled } = vi.hoisted(() => ({
  mockTenancyEnabled: vi.fn(() => true),
}));
vi.mock('../src/accounts/tenancyEnabled.ts', () => ({
  tenancyEnabled: mockTenancyEnabled,
}));

interface Side {
  workspaceId: string;
  projectId: string;
  routeId: string;
  connectionId: string;
  accessToken: string;
}

const KEY = randomBytes(32).toString('base64');
const HOUR = 3_600_000;
const REQUEST_MS = 120_000;
const TEAM_OK: LinearReceipt = {
  version: 1,
  operation: 'team-test',
  outcome: 'ok',
  found: true,
};
let db: Db;
let dispose = () => Promise.resolve();
let at: Date;
let principal: SessionPrincipal;
let applicationId: string;
let a: Side;
let b: Side;
const refresh =
  vi.fn<(grant: LinearRefreshGrant) => Promise<LinearRefreshOutcome>>();

beforeAll(async () => {
  const scratch = await createTestDatabase();
  dispose = scratch.drop;
  await runMigrations(scratch.url);
  db = createDb(scratch.url);
  dispose = async () => {
    try {
      await db.$client.end();
    } finally {
      await scratch.drop();
    }
  };
});

afterAll(async () => {
  await dispose();
});

async function side(name: string): Promise<Side> {
  const workspaceId = randomUUID();
  const projectId = randomUUID();
  await db.insert(workspaces).values({ id: workspaceId, name });
  await db.insert(projects).values({
    id: projectId,
    workspaceId,
    name,
    description: 'Invented workspace isolation fixture',
  });
  await db.insert(memberships).values({
    userId: principal.userId,
    workspaceId,
    role: 'owner',
  });
  const seeded = await seedLinearRoute(db, KEY, {
    workspaceId,
    projectId,
    applicationId,
    accessExpiresAt: new Date(at.getTime() + HOUR),
  });
  const accessToken = `invented-${name}-access`;
  await db
    .update(destinationConnections)
    .set({
      credentials: encryptBound(
        JSON.stringify({
          version: 1,
          accessToken,
          refreshToken: `invented-${name}-refresh`,
          scopes: ['read', 'issues:create'],
        }),
        KEY,
        destinationCredentialsContext(
          DESTINATION_CREDENTIALS_PURPOSE,
          workspaceId,
          projectId,
          seeded.connectionId,
          1,
        ),
      ),
    })
    .where(eq(destinationConnections.id, seeded.connectionId));
  return { ...seeded, workspaceId, projectId, accessToken };
}

beforeEach(async () => {
  await db.delete(destinationAbandonments);
  await db.delete(destinationRequests);
  await db.delete(providerCleanup);
  await db.delete(routes);
  await db.delete(destinationConnections);
  await db.delete(projects);
  await db.delete(oauthApplications);
  await db.delete(users);
  const [clock] = await db.execute<{ now: number }>(
    sql`select (extract(epoch from clock_timestamp()) * 1000)::float8 as now`,
  );
  if (clock === undefined) throw new Error('No fixture clock');
  at = new Date(clock.now);
  const userId = randomUUID();
  const sessionId = randomUUID();
  await db.insert(users).values({
    id: userId,
    email: `${userId}@example.test`,
    passwordHash: 'invented-unused-password-hash',
    passwordChangedAt: at,
    superAdmin: false,
  });
  await db.insert(sessions).values({
    id: sessionId,
    userId,
    tokenDigest: randomBytes(32).toString('hex'),
    expiresAt: new Date(at.getTime() + HOUR),
  });
  principal = { kind: 'session', userId, sessionId, superAdmin: false };
  applicationId = randomUUID();
  await db.insert(oauthApplications).values({
    id: applicationId,
    provider: 'linear',
    generation: 1,
    enabled: true,
    secrets: encryptBound(
      JSON.stringify({
        clientId: 'invented-client',
        clientSecret: 'invented-secret',
      }),
      KEY,
      oauthApplicationContext('linear', applicationId),
    ),
  });
  a = await side('Alpha');
  b = await side('Bravo');
  refresh.mockReset();
  refresh.mockRejectedValue(new Error('Unexpected refresh'));
});

const authorize = (target: Side) => async (tx: DbTransaction) =>
  (await authorizeWorkspace(
    tx,
    principal,
    target.workspaceId,
    'manage-routes',
    at,
  )) !== null;

const resolve = (target: Side) =>
  resolveLinearAccess(
    db,
    KEY,
    { ...target, now: () => at, authorize: authorize(target) },
    refresh,
  );

async function ready(target: Side) {
  const result = await resolve(target);
  if (result.status !== 'ready' || result.expiresAt === null)
    throw new Error('Fixture route was not ready');
  const binding = connectedLinearBinding(result.binding);
  if (binding === null) throw new Error('Fixture route was not connected');
  return { ...result, binding, expiresAt: result.expiresAt };
}

async function admit(
  target: Side,
  operation: LinearRequestOperation = 'team-test',
) {
  const access = await ready(target);
  const admitted = await admitLinearRequest(db, KEY, {
    ...access,
    operation,
    issueId: operation === 'team-test' ? null : randomUUID(),
    timeoutMs: REQUEST_MS,
    authorize: authorize(target),
  });
  if (admitted.status !== 'admitted') throw new Error(admitted.reason);
  return admitted.permit;
}

async function state(target: Side) {
  return {
    projects: await db
      .select()
      .from(projects)
      .where(eq(projects.id, target.projectId)),
    routes: await db
      .select()
      .from(routes)
      .where(eq(routes.projectId, target.projectId))
      .orderBy(asc(routes.id)),
    connections: await db
      .select()
      .from(destinationConnections)
      .where(eq(destinationConnections.projectId, target.projectId))
      .orderBy(asc(destinationConnections.id)),
    requests: await db
      .select()
      .from(destinationRequests)
      .where(eq(destinationRequests.projectId, target.projectId))
      .orderBy(asc(destinationRequests.id)),
    cleanup: await db
      .select()
      .from(providerCleanup)
      .where(eq(providerCleanup.projectId, target.projectId))
      .orderBy(asc(providerCleanup.id)),
    abandonments: await db
      .select()
      .from(destinationAbandonments)
      .where(eq(destinationAbandonments.projectId, target.projectId))
      .orderBy(asc(destinationAbandonments.id)),
  };
}

const remove = (target: Side) =>
  db.transaction((tx) =>
    removeDestination(tx, KEY, {
      ...target,
      actorId: principal.userId,
      now: at,
      authorizeConnected: authorize(target),
    }),
  );

describe('connected destinations across two workspaces of one ordinary owner', () => {
  it.each(['output', 'details', 'credentials'] as const)(
    'refuses copied %s ciphertext without modifying either workspace, while the peer remains usable',
    async (field) => {
      expect((await ready(a)).authorization).toBe(`Bearer ${a.accessToken}`);
      const peer = await state(b);
      const [routeB] = peer.routes;
      const [connectionB] = peer.connections;
      if (routeB === undefined || connectionB === undefined)
        throw new Error('No peer fixture');
      if (field === 'output')
        await db
          .update(routes)
          .set({ outputConfig: routeB.outputConfig })
          .where(eq(routes.id, a.routeId));
      else
        await db
          .update(destinationConnections)
          .set({ [field]: connectionB[field] })
          .where(eq(destinationConnections.id, a.connectionId));
      const corrupted = await state(a);
      expect(await resolve(a)).toEqual({
        status: 'unavailable',
        reason: 'unreadable',
      });
      expect(await state(a)).toEqual(corrupted);
      expect((await ready(b)).authorization).toBe(`Bearer ${b.accessToken}`);
      expect(await state(b)).toEqual(peer);
    },
  );

  it('refuses foreign route and binding references with no request or cleanup, then admits its own route', async () => {
    const own = await ready(a);
    const beforeA = await state(a);
    const beforeB = await state(b);
    for (const target of [
      { ...a, routeId: b.routeId },
      { ...a, routeId: b.routeId, projectId: b.projectId },
    ])
      expect(await resolve(target)).toEqual({
        status: 'unavailable',
        reason: 'gone',
      });
    for (const binding of [
      { ...own.binding, connectionId: b.connectionId },
      { ...own.binding, routeId: b.routeId, projectId: b.projectId },
    ])
      expect(
        await admitLinearRequest(db, KEY, {
          ...own,
          binding,
          operation: 'team-test',
          issueId: null,
          timeoutMs: REQUEST_MS,
          authorize: authorize(a),
        }),
      ).toEqual({ status: 'withdrawn', reason: 'gone' });
    expect(await remove({ ...a, routeId: b.routeId })).toBe('missing');
    expect(await state(a)).toEqual(beforeA);
    expect(await state(b)).toEqual(beforeB);
    const permit = await admit(a);
    expect(await finishLinearRequest(db, permit, TEAM_OK, null)).toBe(
      'finished',
    );
    expect(await state(b)).toEqual(beforeB);
    expect((await ready(b)).authorization).toBe(`Bearer ${b.accessToken}`);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('rejects a foreign request id and enforces exact owner, connection and generation on its own permit', async () => {
    const alpha = await admit(a);
    const bravo = await admit(b);
    const beforeA = await state(a);
    const beforeB = await state(b);
    const record = vi.fn(() => Promise.resolve('recorded' as const));
    for (const forged of [
      { ...alpha, requestId: bravo.requestId },
      { ...alpha, owner: bravo.owner },
      { ...alpha, connectionId: bravo.connectionId },
      { ...alpha, generation: alpha.generation + 1 },
    ])
      expect(await finishLinearRequest(db, forged, TEAM_OK, record)).toBe(
        'lost',
      );
    expect(record).not.toHaveBeenCalled();
    expect(await state(a)).toEqual(beforeA);
    expect(await state(b)).toEqual(beforeB);
    expect(
      await finishLinearRequest(db, alpha, TEAM_OK, async (tx) => {
        await tx
          .update(projects)
          .set({ name: 'Alpha accounted' })
          .where(eq(projects.id, a.projectId));
        return 'recorded';
      }),
    ).toBe('finished');
    expect((await state(a)).projects[0]?.name).toBe('Alpha accounted');
    expect(await state(b)).toEqual(beforeB);
    expect(await finishLinearRequest(db, bravo, TEAM_OK, null)).toBe(
      'finished',
    );
  });

  it('closes only A, preserves a late owned receipt after authority loss, and lets B keep admitting', async () => {
    const access = await ready(a);
    const permit = await admit(a);
    const peer = await state(b);
    expect(await remove(a)).toBe('busy');
    expect(
      await admitLinearRequest(db, KEY, {
        ...access,
        operation: 'team-test',
        issueId: null,
        timeoutMs: REQUEST_MS,
        authorize: authorize(a),
      }),
    ).toEqual({ status: 'withdrawn', reason: 'admission-closed' });
    expect((await state(a)).requests).toHaveLength(1);
    await db
      .delete(memberships)
      .where(
        and(
          eq(memberships.workspaceId, a.workspaceId),
          eq(memberships.userId, principal.userId),
        ),
      );
    expect(await resolve(a)).toEqual({
      status: 'unavailable',
      reason: 'scope',
    });
    expect(
      await finishLinearRequest(db, permit, TEAM_OK, async (tx) =>
        (await authorize(a)(tx)) ? 'recorded' : 'fenced',
      ),
    ).toBe('fenced');
    expect((await state(a)).requests[0]?.result).toMatchObject({
      accounting: 'fenced',
    });
    expect(await remove(a)).toBe('refused');
    expect(await state(b)).toEqual(peer);
    const ownPeer = await admit(b);
    expect(await finishLinearRequest(db, ownPeer, TEAM_OK, null)).toBe(
      'finished',
    );
  });

  it('abandons only A and retains its exact-owner late result without restoring a route', async () => {
    const permit = await admit(a, 'issue-create');
    const peer = await state(b);
    expect(
      await finishLinearRequest(
        db,
        permit,
        {
          version: 1,
          operation: 'issue-create',
          outcome: 'unknown',
        },
        null,
      ),
    ).toBe('uncertain');
    expect(await remove(a)).toBe('needs-resolution');
    expect(
      await db.transaction((tx) =>
        abandonDestination(tx, KEY, {
          ...a,
          actorId: principal.userId,
          acknowledged: true,
          authorizeConnected: authorize(a),
        }),
      ),
    ).toBe('abandoned');
    const abandoned = await state(a);
    expect(abandoned.routes).toEqual([]);
    expect(abandoned.connections[0]).toMatchObject({
      state: 'disconnected',
      credentials: null,
    });
    expect(abandoned.requests[0]).toMatchObject({
      state: 'uncertain',
      owner: permit.owner,
    });
    expect(abandoned.abandonments[0]?.initialCurrent).not.toBeNull();
    const receipt = {
      version: 1 as const,
      operation: 'issue-create' as const,
      outcome: 'ok' as const,
      issue: { id: randomUUID(), url: 'https://linear.app/alpha/issue/A-1' },
    };
    const record = vi.fn(
      async (tx: DbTransaction): Promise<'recorded' | 'fenced'> => {
        const [live] = await tx
          .select({ id: routes.id })
          .from(routes)
          .where(
            and(
              eq(routes.id, a.routeId),
              eq(routes.connectionId, permit.connectionId),
            ),
          );
        return live === undefined ? 'fenced' : 'recorded';
      },
    );
    expect(
      await finishLinearRequest(
        db,
        { ...permit, owner: randomUUID() },
        receipt,
        record,
      ),
    ).toBe('lost');
    expect(record).not.toHaveBeenCalled();
    expect(await finishLinearRequest(db, permit, receipt, record)).toBe(
      'fenced',
    );
    const after = await state(a);
    expect(after.routes).toEqual([]);
    expect(after.requests[0]?.result).toEqual({
      receipt,
      accounting: 'fenced',
    });
    expect(await state(b)).toEqual(peer);
    expect((await ready(b)).authorization).toBe(`Bearer ${b.accessToken}`);
  });

  it('stores an A refresh after closure while a live B request can finish independently', async () => {
    await db
      .update(destinationConnections)
      .set({ accessExpiresAt: new Date(at.getTime() - 1) })
      .where(eq(destinationConnections.id, a.connectionId));
    let peer: Awaited<ReturnType<typeof state>> | null = null;
    let observed: LinearRefreshGrant | null = null;
    let peerFinish: LinearFinish | null = null;
    let closure: Awaited<ReturnType<typeof remove>> | null = null;
    refresh.mockImplementation(async (grant) => {
      observed = grant;
      const permit = await admit(b);
      peerFinish = await finishLinearRequest(db, permit, TEAM_OK, null);
      peer = await state(b);
      closure = await remove(a);
      return {
        kind: 'granted',
        accessToken: 'invented-Alpha-new-access',
        refreshToken: 'invented-Alpha-new-refresh',
        scopes: ['read', 'issues:create'],
        expiresInSeconds: HOUR / MILLISECONDS_PER_SECOND,
      };
    });
    const result = await resolve(a);
    expect(observed).toMatchObject({ refreshToken: 'invented-Alpha-refresh' });
    expect(peerFinish).toBe('finished');
    expect(closure).toBe('needs-resolution');
    expect(result).toEqual({
      status: 'unavailable',
      reason: 'admission-closed',
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    const own = await state(a);
    expect(own.connections[0]).toMatchObject({
      state: 'active',
      refreshState: 'idle',
    });
    const [connection] = own.connections;
    if (connection?.credentials === null || connection === undefined)
      throw new Error('No stored refreshed credentials');
    expect(
      openBound(
        connection.credentials,
        KEY,
        destinationCredentialsContext(
          DESTINATION_CREDENTIALS_PURPOSE,
          a.workspaceId,
          a.projectId,
          a.connectionId,
          connection.generation,
        ),
        linearCredentialsSchema,
      ),
    ).toMatchObject({
      accessToken: 'invented-Alpha-new-access',
      refreshToken: 'invented-Alpha-new-refresh',
    });
    expect(own.connections[0]?.previousCredentials).not.toBeNull();
    expect(await state(b)).toEqual(peer);
    expect((await ready(b)).authorization).toBe(`Bearer ${b.accessToken}`);
    expect(await remove(a)).toBe('manual-linear');
    expect(await state(b)).toEqual(peer);
  });
});
