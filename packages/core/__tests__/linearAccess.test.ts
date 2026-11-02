import { randomBytes, randomUUID } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_WORKSPACE_ID,
  DESTINATION_CONNECTION_LOCK_PREFIX,
  DESTINATION_CREDENTIALS_PURPOSE,
  DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE,
  LINEAR_PREVIOUS_CREDENTIALS_MS,
  LINEAR_REFRESH_SKEW_MS,
} from '../src/constants.ts';
import { decryptBound } from '../src/crypto/decryptBound.ts';
import { destinationCredentialsContext } from '../src/crypto/destinationCredentialsContext.ts';
import { destinationDetailsContext } from '../src/crypto/destinationDetailsContext.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { oauthApplicationContext } from '../src/crypto/oauthApplicationContext.ts';
import { routeContext } from '../src/crypto/routeContext.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  destinationConnections,
  oauthApplications,
  projects,
  providerCleanup,
  routes,
  users,
  workspaces,
} from '../src/db/schema.ts';
import { pruneLinearPrevious } from '../src/oauth/pruneLinearPrevious.ts';
import { removeDestination } from '../src/oauth/removeDestination.ts';
import { resolveLinearAccess } from '../src/oauth/resolveLinearAccess.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type {
  DbTransaction,
  LinearRefreshGrant,
  LinearRefreshOutcome,
} from '../src/types.ts';

const AT = new Date('2026-10-20T10:00:00Z');
const MINUTE = 60_000;
const KEY = randomBytes(32).toString('base64');
const FRESH = new Date(AT.getTime() + 60 * MINUTE);
const NEAR = new Date(AT.getTime() + LINEAR_REFRESH_SKEW_MS - MINUTE);
const granted: LinearRefreshOutcome = {
  kind: 'granted',
  accessToken: 'invented-new-access',
  refreshToken: 'invented-new-refresh',
  expiresInSeconds: 86_399,
  scopes: ['read', 'issues:create'],
};

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
let otherProjectId: string;
let actorId: string;
let appId: string;

const credentialsContext = (
  purpose: string,
  connectionId: string,
  generation = 1,
) =>
  destinationCredentialsContext(
    purpose,
    DEFAULT_WORKSPACE_ID,
    projectId,
    connectionId,
    generation,
  );

async function linearRoute(
  options: {
    accessExpiresAt?: Date;
    outputTeam?: string;
    detailsTeam?: string;
    sealGeneration?: number;
    sealPurpose?: string;
    outputConnection?: string;
  } = {},
) {
  const connectionId = randomUUID();
  await db.insert(destinationConnections).values({
    id: connectionId,
    projectId,
    provider: 'linear',
    applicationId: appId,
    details: encryptBound(
      JSON.stringify({
        version: 1,
        provider: 'linear',
        organizationId: 'org-1',
        organizationName: 'Northwind',
        teamId: options.detailsTeam ?? 'team-1',
        teamName: 'Payments',
      }),
      KEY,
      destinationDetailsContext(
        DEFAULT_WORKSPACE_ID,
        projectId,
        'linear',
        connectionId,
      ),
    ),
    credentials: encryptBound(
      JSON.stringify({
        version: 1,
        accessToken: 'invented-access',
        refreshToken: 'invented-refresh',
        scopes: ['read', 'issues:create'],
      }),
      KEY,
      credentialsContext(
        options.sealPurpose ?? DESTINATION_CREDENTIALS_PURPOSE,
        connectionId,
        options.sealGeneration ?? 1,
      ),
    ),
    accessExpiresAt: options.accessExpiresAt ?? FRESH,
  });
  const routeId = randomUUID();
  await db.insert(routes).values({
    id: routeId,
    projectId,
    match: {},
    outputType: 'linear',
    outputConfig: encryptBound(
      JSON.stringify({
        kind: 'linear',
        teamId: options.outputTeam ?? 'team-1',
        connectionId: options.outputConnection ?? connectionId,
      }),
      KEY,
      routeContext(DEFAULT_WORKSPACE_ID, routeId),
    ),
    connectionId,
  });
  return { routeId, connectionId };
}

function refresher(
  respond: (grant: LinearRefreshGrant) => Promise<LinearRefreshOutcome> = () =>
    Promise.resolve(granted),
) {
  const grants: LinearRefreshGrant[] = [];
  return {
    grants,
    refresh: (grant: LinearRefreshGrant) => {
      grants.push(grant);
      return respond(grant);
    },
  };
}

const resolve = (
  routeId: string,
  refresh: (grant: LinearRefreshGrant) => Promise<LinearRefreshOutcome>,
  options: {
    project?: string;
    now?: Date;
    authorize?: (tx: DbTransaction) => Promise<boolean>;
    db?: typeof db;
  } = {},
) =>
  resolveLinearAccess(
    options.db ?? db,
    KEY,
    {
      routeId,
      projectId: options.project ?? projectId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      now: () => options.now ?? AT,
      authorize: options.authorize ?? (() => Promise.resolve(true)),
    },
    refresh,
  );

async function connection(id: string) {
  const [row] = await db
    .select()
    .from(destinationConnections)
    .where(eq(destinationConnections.id, id));
  if (row === undefined) throw new Error('no connection');
  return row;
}

const waitingLocks = async () => {
  const [row] = await db.execute<{ waiting: number }>(
    sql`select count(*)::int as waiting from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`,
  );
  return row?.waiting ?? 0;
};

function holdConnectionLock(connectionId: string) {
  let release: () => void = () => undefined;
  let held = false;
  const done = db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${DESTINATION_CONNECTION_LOCK_PREFIX + connectionId}, 0))`,
    );
    held = true;
    await new Promise<void>((resolveRelease) => {
      release = resolveRelease;
    });
  });
  return {
    acquired: () => expect.poll(() => held).toBe(true),
    release: async () => {
      release();
      await done;
    },
  };
}

async function app() {
  const [row] = await db
    .select()
    .from(oauthApplications)
    .where(eq(oauthApplications.id, appId));
  if (row === undefined) throw new Error('no app');
  return row;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  const inserted = await db
    .insert(projects)
    .values([
      { workspaceId: DEFAULT_WORKSPACE_ID, name: 'Zuripay', description: 'Z' },
      { workspaceId: DEFAULT_WORKSPACE_ID, name: 'Other', description: 'O' },
    ])
    .returning({ id: projects.id });
  projectId = inserted[0]?.id ?? '';
  const [actor] = await db
    .insert(users)
    .values({
      email: 'owner@example.test',
      passwordHash: 'unused',
      superAdmin: true,
      passwordChangedAt: new Date(),
    })
    .returning({ id: users.id });
  actorId = actor?.id ?? '';
  otherProjectId = inserted[1]?.id ?? '';
});

beforeEach(async () => {
  await db.delete(providerCleanup);
  await db.delete(routes);
  await db.delete(destinationConnections);
  await db.delete(oauthApplications);
  appId = randomUUID();
  await db.insert(oauthApplications).values({
    id: appId,
    provider: 'linear',
    generation: 1,
    enabled: true,
    secrets: encryptBound(
      JSON.stringify({
        clientId: 'invented-client',
        clientSecret: 'invented-secret',
      }),
      KEY,
      oauthApplicationContext('linear', appId),
    ),
  });
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('resolveLinearAccess binding', () => {
  it('returns the raw key for a manual route and Bearer for a connected one', async () => {
    const manualId = randomUUID();
    await db.insert(routes).values({
      id: manualId,
      projectId,
      match: {},
      outputType: 'linear',
      outputConfig: encryptBound(
        JSON.stringify({
          kind: 'linear',
          apiKey: 'lin_api_invented',
          teamId: 'team-1',
        }),
        KEY,
        routeContext(DEFAULT_WORKSPACE_ID, manualId),
      ),
    });
    const { refresh, grants } = refresher();
    expect(await resolve(manualId, refresh)).toMatchObject({
      status: 'ready',
      authorization: 'lin_api_invented',
      expiresAt: null,
    });
    const { routeId, connectionId } = await linearRoute();
    expect(await resolve(routeId, refresh)).toEqual({
      status: 'ready',
      authorization: 'Bearer invented-access',
      expiresAt: FRESH,
      binding: {
        routeId,
        projectId,
        workspaceId: DEFAULT_WORKSPACE_ID,
        teamId: 'team-1',
        connectionId,
        applicationId: appId,
        generation: 1,
        revision: 1,
        applicationRevision: 1,
      },
    });
    expect(grants).toEqual([]);
  });

  it('never falls back to another project, connection, team or seal', async () => {
    const { refresh, grants } = refresher();
    const unavailable = (reason: string) => ({ status: 'unavailable', reason });
    const plain = await linearRoute();
    expect(
      await resolve(plain.routeId, refresh, { project: otherProjectId }),
    ).toEqual(unavailable('gone'));
    const foreign = await linearRoute({ outputConnection: plain.connectionId });
    expect(await resolve(foreign.routeId, refresh)).toEqual(
      unavailable('gone'),
    );
    const team = await linearRoute({ detailsTeam: 'team-2' });
    expect(await resolve(team.routeId, refresh)).toEqual(unavailable('gone'));
    const epoch = await linearRoute({ sealGeneration: 2 });
    expect(await resolve(epoch.routeId, refresh)).toEqual(
      unavailable('unreadable'),
    );
    const purpose = await linearRoute({
      sealPurpose: DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE,
    });
    expect(await resolve(purpose.routeId, refresh)).toEqual(
      unavailable('unreadable'),
    );
    expect(
      await resolve(plain.routeId, refresh, {
        authorize: () => Promise.resolve(false),
      }),
    ).toEqual(unavailable('scope'));
    expect(grants).toEqual([]);
  });

  it.each([
    { field: 'credentials', dimension: 'workspace' },
    { field: 'credentials', dimension: 'project' },
    { field: 'credentials', dimension: 'connection' },
    { field: 'details', dimension: 'workspace' },
    { field: 'details', dimension: 'project' },
    { field: 'details', dimension: 'connection' },
    { field: 'output', dimension: 'workspace' },
    { field: 'output', dimension: 'route' },
  ] as const)(
    'refuses $field sealed for another $dimension alone, keeps the row and leaves a peer ready',
    async ({ field, dimension }) => {
      const { refresh, grants } = refresher();
      const target = await linearRoute();
      const peer = await linearRoute();
      const workspace =
        dimension === 'workspace' ? randomUUID() : DEFAULT_WORKSPACE_ID;
      const project = dimension === 'project' ? otherProjectId : projectId;
      const sealedConnection =
        dimension === 'connection' ? peer.connectionId : target.connectionId;
      if (field === 'output')
        await db
          .update(routes)
          .set({
            outputConfig: encryptBound(
              JSON.stringify({
                kind: 'linear',
                teamId: 'team-1',
                connectionId: target.connectionId,
              }),
              KEY,
              routeContext(
                workspace,
                dimension === 'route' ? peer.routeId : target.routeId,
              ),
            ),
          })
          .where(eq(routes.id, target.routeId));
      else
        await db
          .update(destinationConnections)
          .set(
            field === 'credentials'
              ? {
                  credentials: encryptBound(
                    JSON.stringify({
                      version: 1,
                      accessToken: 'invented-access',
                      refreshToken: 'invented-refresh',
                      scopes: ['read', 'issues:create'],
                    }),
                    KEY,
                    destinationCredentialsContext(
                      DESTINATION_CREDENTIALS_PURPOSE,
                      workspace,
                      project,
                      sealedConnection,
                      1,
                    ),
                  ),
                }
              : {
                  details: encryptBound(
                    JSON.stringify({
                      version: 1,
                      provider: 'linear',
                      organizationId: 'org-1',
                      organizationName: 'Northwind',
                      teamId: 'team-1',
                      teamName: 'Payments',
                    }),
                    KEY,
                    destinationDetailsContext(
                      workspace,
                      project,
                      'linear',
                      sealedConnection,
                    ),
                  ),
                },
          )
          .where(eq(destinationConnections.id, target.connectionId));
      const [routeBefore] = await db
        .select()
        .from(routes)
        .where(eq(routes.id, target.routeId));
      const connectionBefore = await connection(target.connectionId);
      expect(await resolve(target.routeId, refresh)).toEqual({
        status: 'unavailable',
        reason: 'unreadable',
      });
      expect(
        (
          await db.select().from(routes).where(eq(routes.id, target.routeId))
        )[0],
      ).toEqual(routeBefore);
      expect(await connection(target.connectionId)).toEqual(connectionBefore);
      expect(await resolve(peer.routeId, refresh)).toMatchObject({
        status: 'ready',
      });
      expect(grants).toEqual([]);
    },
  );

  it('refuses a paused app, a credential error or a connection needing reconnect', async () => {
    const { refresh } = refresher();
    const { routeId, connectionId } = await linearRoute();
    await db
      .update(oauthApplications)
      .set({ enabled: false })
      .where(eq(oauthApplications.id, appId));
    expect(await resolve(routeId, refresh)).toMatchObject({
      reason: 'paused-app',
    });
    await db
      .update(oauthApplications)
      .set({ enabled: true, credentialErrorRevision: 1, credentialErrorAt: AT })
      .where(eq(oauthApplications.id, appId));
    expect(await resolve(routeId, refresh)).toMatchObject({
      reason: 'app-attention',
    });
    await db
      .update(destinationConnections)
      .set({ state: 'needs-reconnect' })
      .where(eq(destinationConnections.id, connectionId));
    expect(await resolve(routeId, refresh)).toMatchObject({
      reason: 'reconnect',
    });
  });
});

describe('resolveLinearAccess refresh', () => {
  it('refreshes a near or expired token once and keeps the old pair as previous evidence', async () => {
    for (const accessExpiresAt of [NEAR, new Date(AT.getTime() - MINUTE)]) {
      const { routeId, connectionId } = await linearRoute({ accessExpiresAt });
      const { refresh, grants } = refresher();
      const result = await resolve(routeId, refresh);
      expect(result).toMatchObject({
        status: 'ready',
        authorization: 'Bearer invented-new-access',
        expiresAt: new Date(AT.getTime() + 86_399_000),
        binding: { revision: 3 },
      });
      expect(grants).toEqual([
        {
          clientId: 'invented-client',
          clientSecret: 'invented-secret',
          refreshToken: 'invented-refresh',
        },
      ]);
      const row = await connection(connectionId);
      expect(row).toMatchObject({
        refreshState: 'idle',
        refreshToken: null,
        refreshStartedAt: null,
        revision: 3,
        previousCredentialsExpiresAt: new Date(
          AT.getTime() + LINEAR_PREVIOUS_CREDENTIALS_MS,
        ),
      });
      if (row.credentials === null || row.previousCredentials === null)
        throw new Error('credentials missing');
      expect(
        JSON.parse(
          decryptBound(
            row.credentials,
            KEY,
            credentialsContext(DESTINATION_CREDENTIALS_PURPOSE, connectionId),
          ),
        ),
      ).toMatchObject({ refreshToken: 'invented-new-refresh' });
      expect(
        JSON.parse(
          decryptBound(
            row.previousCredentials,
            KEY,
            credentialsContext(
              DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE,
              connectionId,
            ),
          ),
        ),
      ).toEqual({
        version: 1,
        accessToken: 'invented-access',
        refreshToken: 'invented-refresh',
        scopes: ['read', 'issues:create'],
        accessExpiresAt: accessExpiresAt.toISOString(),
      });
      expect(() =>
        decryptBound(
          row.previousCredentials ?? '',
          KEY,
          credentialsContext(DESTINATION_CREDENTIALS_PURPOSE, connectionId),
        ),
      ).toThrow();
    }
  });

  it('lets parallel callers share one exchange, and never takes over a running or uncertain claim', async () => {
    const { routeId, connectionId } = await linearRoute({
      accessExpiresAt: NEAR,
    });
    let release: (outcome: LinearRefreshOutcome) => void = () => undefined;
    const { refresh, grants } = refresher(
      () =>
        new Promise((resolveOutcome) => {
          release = resolveOutcome;
        }),
    );
    const first = resolve(routeId, refresh);
    await expect.poll(() => grants.length).toBe(1);
    expect(await resolve(routeId, refresh)).toMatchObject({
      reason: 'refresh-busy',
    });
    expect(
      await resolve(routeId, refresh, {
        now: new Date(AT.getTime() + 600 * MINUTE),
      }),
    ).toMatchObject({ reason: 'refresh-busy' });
    release({ kind: 'uncertain' });
    expect(await first).toMatchObject({ reason: 'refresh-uncertain' });
    const row = await connection(connectionId);
    expect(row).toMatchObject({ refreshState: 'uncertain', revision: 3 });
    expect(row.refreshToken).not.toBeNull();
    expect(
      await resolve(routeId, refresh, {
        now: new Date(AT.getTime() + 6000 * MINUTE),
      }),
    ).toMatchObject({ reason: 'refresh-uncertain' });
    expect(grants).toHaveLength(1);
  });

  it('maps each refresh outcome to its durable state', async () => {
    const cases: [LinearRefreshOutcome, string, object][] = [
      [
        { kind: 'grant-rejected' },
        'reconnect',
        { state: 'needs-reconnect', refreshState: 'idle' },
      ],
      [
        { kind: 'client-rejected' },
        'app-attention',
        { state: 'active', refreshState: 'idle' },
      ],
      [{ kind: 'retry' }, 'retry', { state: 'active', refreshState: 'idle' }],
      [
        { kind: 'uncertain' },
        'refresh-uncertain',
        { state: 'active', refreshState: 'uncertain' },
      ],
    ];
    for (const [outcome, reason, state] of cases) {
      await db
        .update(oauthApplications)
        .set({ credentialErrorRevision: null, credentialErrorAt: null })
        .where(eq(oauthApplications.id, appId));
      const { routeId, connectionId } = await linearRoute({
        accessExpiresAt: NEAR,
      });
      const { refresh } = refresher(() => Promise.resolve(outcome));
      expect(await resolve(routeId, refresh)).toEqual({
        status: 'unavailable',
        reason,
      });
      expect(await connection(connectionId)).toMatchObject({
        ...state,
        revision: 3,
        previousCredentials: null,
      });
      expect((await app()).credentialErrorRevision).toBe(
        outcome.kind === 'client-rejected' ? 1 : null,
      );
    }
  });

  it('treats a transport that throws as uncertain', async () => {
    const { routeId, connectionId } = await linearRoute({
      accessExpiresAt: NEAR,
    });
    expect(
      await resolve(routeId, () => Promise.reject(new Error('socket lost'))),
    ).toMatchObject({ reason: 'refresh-uncertain' });
    expect((await connection(connectionId)).refreshState).toBe('uncertain');
  });

  it('does not stamp a replacement app revision with an old secret failure', async () => {
    const { routeId } = await linearRoute({ accessExpiresAt: NEAR });
    const { refresh } = refresher(async () => {
      await db
        .update(oauthApplications)
        .set({ revision: 2 })
        .where(eq(oauthApplications.id, appId));
      return { kind: 'client-rejected' };
    });
    await resolve(routeId, refresh);
    expect(await app()).toMatchObject({
      revision: 2,
      credentialErrorRevision: null,
    });
  });

  it('stores a returned pair even when the app is turned off mid-refresh, then refuses use', async () => {
    const { routeId, connectionId } = await linearRoute({
      accessExpiresAt: NEAR,
    });
    const { refresh } = refresher(async () => {
      await db
        .update(oauthApplications)
        .set({ enabled: false })
        .where(eq(oauthApplications.id, appId));
      return granted;
    });
    expect(await resolve(routeId, refresh)).toMatchObject({
      reason: 'paused-app',
    });
    const row = await connection(connectionId);
    expect(row).toMatchObject({ refreshState: 'idle', revision: 3 });
    expect(row.previousCredentials).not.toBeNull();
  });

  it('loses the finish when its claim was fenced, and leaves the successor alone', async () => {
    const { routeId, connectionId } = await linearRoute({
      accessExpiresAt: NEAR,
    });
    const { refresh } = refresher(async () => {
      await db
        .update(destinationConnections)
        .set({ generation: 2 })
        .where(eq(destinationConnections.id, connectionId));
      return granted;
    });
    expect(await resolve(routeId, refresh)).toMatchObject({ reason: 'lost' });
    expect(await connection(connectionId)).toMatchObject({
      generation: 2,
      refreshState: 'running',
      previousCredentials: null,
    });
  });

  it('retries only storage after a failed commit, never the exchange', async () => {
    const { routeId, connectionId } = await linearRoute({
      accessExpiresAt: NEAR,
    });
    const { refresh, grants } = refresher();
    let calls = 0;
    const result = await resolve(routeId, refresh, {
      authorize: () => {
        calls += 1;
        if (calls === 2) throw new Error('connection reset');
        return Promise.resolve(true);
      },
    });
    expect(result).toMatchObject({ status: 'ready' });
    expect(grants).toHaveLength(1);
    expect((await connection(connectionId)).revision).toBe(3);

    const stuck = await linearRoute({ accessExpiresAt: NEAR });
    const second = refresher();
    let claimed = false;
    await expect(
      resolve(stuck.routeId, second.refresh, {
        authorize: () => {
          if (claimed) throw new Error('connection reset');
          claimed = true;
          return Promise.resolve(true);
        },
      }),
    ).rejects.toThrow('connection reset');
    expect(second.grants).toHaveLength(1);
    expect(await connection(stuck.connectionId)).toMatchObject({
      refreshState: 'running',
      revision: 2,
    });
  });

  it('keeps unexpired previous evidence instead of rotating again, and does not chase a short grant', async () => {
    const { routeId } = await linearRoute({ accessExpiresAt: NEAR });
    const { refresh, grants } = refresher(() =>
      Promise.resolve({ ...granted, expiresInSeconds: 60 }),
    );
    expect(await resolve(routeId, refresh)).toMatchObject({
      reason: 'short-lifetime',
    });
    expect(await resolve(routeId, refresh)).toMatchObject({
      reason: 'evidence-retained',
    });
    expect(grants).toHaveLength(1);
  });
});

describe('resolveLinearAccess after waiting', () => {
  it('rechecks authority and the workspace after the connection lock wait', async () => {
    for (const lose of ['authority', 'workspace'] as const) {
      const { routeId, connectionId } = await linearRoute({
        accessExpiresAt: NEAR,
      });
      const { refresh, grants } = refresher();
      let allowed = true;
      const lock = holdConnectionLock(connectionId);
      await lock.acquired();
      const result = resolve(routeId, refresh, {
        authorize: () => Promise.resolve(allowed),
      });
      await expect.poll(waitingLocks).toBe(1);
      if (lose === 'authority') allowed = false;
      else
        await db
          .update(workspaces)
          .set({ status: 'suspended' })
          .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
      await lock.release();
      expect(await result).toMatchObject({
        reason: lose === 'authority' ? 'scope' : 'workspace',
      });
      expect(grants).toEqual([]);
      expect((await connection(connectionId)).refreshState).toBe('idle');
      await db
        .update(workspaces)
        .set({ status: 'active' })
        .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
    }
  });

  it('refuses a fresh token when the app secrets cannot be read', async () => {
    const { routeId } = await linearRoute();
    await db
      .update(oauthApplications)
      .set({ secrets: 'v2.not.a.secret' })
      .where(eq(oauthApplications.id, appId));
    const { refresh, grants } = refresher();
    expect(await resolve(routeId, refresh)).toMatchObject({
      reason: 'app-attention',
    });
    expect(grants).toEqual([]);
  });

  it('keeps a returned pair when the app becomes unreadable mid-refresh, and reports a new app revision', async () => {
    const corrupt = await linearRoute({ accessExpiresAt: NEAR });
    const broken = refresher(async () => {
      await db
        .update(oauthApplications)
        .set({ secrets: 'v2.not.a.secret' })
        .where(eq(oauthApplications.id, appId));
      return granted;
    });
    expect(await resolve(corrupt.routeId, broken.refresh)).toMatchObject({
      reason: 'app-attention',
    });
    expect(await connection(corrupt.connectionId)).toMatchObject({
      refreshState: 'idle',
      revision: 3,
    });
    expect(
      (await connection(corrupt.connectionId)).previousCredentials,
    ).not.toBeNull();

    await db
      .update(oauthApplications)
      .set({
        secrets: encryptBound(
          JSON.stringify({
            clientId: 'invented-client',
            clientSecret: 'invented-secret',
          }),
          KEY,
          oauthApplicationContext('linear', appId),
        ),
      })
      .where(eq(oauthApplications.id, appId));
    const bumped = await linearRoute({ accessExpiresAt: NEAR });
    const toggled = refresher(async () => {
      await db
        .update(oauthApplications)
        .set({ revision: 2 })
        .where(eq(oauthApplications.id, appId));
      return granted;
    });
    expect(await resolve(bumped.routeId, toggled.refresh)).toMatchObject({
      status: 'ready',
      binding: { applicationRevision: 2 },
    });
  });

  it('reports lost, never re-exchanges, when a commit succeeded but its reply was lost', async () => {
    const { routeId, connectionId } = await linearRoute({
      accessExpiresAt: NEAR,
    });
    let transactions = 0;
    const flaky = new Proxy(db, {
      get(target, property, receiver): unknown {
        if (property !== 'transaction') {
          const value: unknown = Reflect.get(target, property, receiver);
          return value;
        }
        return async (...args: Parameters<typeof db.transaction>) => {
          transactions += 1;
          const result = await target.transaction(...args);
          if (transactions === 2) throw new Error('reply lost');
          return result;
        };
      },
    });
    const { refresh, grants } = refresher();
    expect(await resolve(routeId, refresh, { db: flaky })).toMatchObject({
      reason: 'lost',
    });
    expect(grants).toHaveLength(1);
    const row = await connection(connectionId);
    expect(row).toMatchObject({ refreshState: 'idle', revision: 3 });
    expect(row.previousCredentials).not.toBeNull();
  });

  it('reports lost for another terminal transition at the same revision, writing nothing', async () => {
    const { routeId, connectionId } = await linearRoute({
      accessExpiresAt: NEAR,
    });
    const { refresh } = refresher(async () => {
      await db
        .update(destinationConnections)
        .set({
          state: 'disconnected',
          disconnectedAt: AT,
          refreshState: 'idle',
          refreshToken: null,
          refreshStartedAt: null,
          refreshClaimRevision: null,
          revision: 3,
        })
        .where(eq(destinationConnections.id, connectionId));
      return { kind: 'client-rejected' };
    });
    expect(await resolve(routeId, refresh)).toMatchObject({ reason: 'lost' });
    expect(await connection(connectionId)).toMatchObject({
      state: 'disconnected',
      revision: 3,
    });
    expect((await app()).credentialErrorRevision).toBeNull();
  });
});

describe('refresh across a Disconnect', () => {
  const disconnect = (routeId: string) =>
    db.transaction((tx) =>
      removeDestination(tx, KEY, {
        routeId,
        projectId,
        workspaceId: DEFAULT_WORKSPACE_ID,
        actorId,
        now: new Date(),
        authorizeConnected: () => Promise.resolve(true),
      }),
    );

  it('stores the owner’s returned pair after closure, keeps closure and refuses its use', async () => {
    const { routeId, connectionId } = await linearRoute({
      accessExpiresAt: NEAR,
    });
    let barrier: unknown = null;
    const { refresh } = refresher(async () => {
      barrier = await disconnect(routeId);
      return granted;
    });
    expect(await resolve(routeId, refresh)).toEqual({
      status: 'unavailable',
      reason: 'admission-closed',
    });
    expect(barrier).toBe('needs-resolution');
    const row = await connection(connectionId);
    expect(row).toMatchObject({
      state: 'active',
      refreshState: 'idle',
      refreshToken: null,
      revision: 4,
      admissionClosedRevision: 3,
    });
    expect(row.admissionClosedAt).not.toBeNull();
    if (row.credentials === null) throw new Error('credentials missing');
    expect(
      JSON.parse(
        decryptBound(
          row.credentials,
          KEY,
          credentialsContext(DESTINATION_CREDENTIALS_PURPOSE, connectionId),
        ),
      ),
    ).toMatchObject({ refreshToken: 'invented-new-refresh' });
    expect(row.previousCredentials).not.toBeNull();
    expect(await disconnect(routeId)).toBe('manual-linear');
  });

  it('keeps an unknown refresh uncertain after closure', async () => {
    const { routeId, connectionId } = await linearRoute({
      accessExpiresAt: NEAR,
    });
    const { refresh } = refresher(async () => {
      await disconnect(routeId);
      return { kind: 'uncertain' };
    });
    expect(await resolve(routeId, refresh)).toMatchObject({
      reason: 'refresh-uncertain',
    });
    expect(await connection(connectionId)).toMatchObject({
      refreshState: 'uncertain',
      revision: 4,
      admissionClosedRevision: 3,
    });
    expect(await disconnect(routeId)).toBe('needs-resolution');
  });

  it('still fences an owner when anything besides closure changed the revision', async () => {
    const { routeId, connectionId } = await linearRoute({
      accessExpiresAt: NEAR,
    });
    const { refresh } = refresher(async () => {
      await disconnect(routeId);
      await db
        .update(destinationConnections)
        .set({ revision: 9 })
        .where(eq(destinationConnections.id, connectionId));
      return granted;
    });
    expect(await resolve(routeId, refresh)).toMatchObject({ reason: 'lost' });
    expect(await connection(connectionId)).toMatchObject({
      refreshState: 'running',
      revision: 9,
    });
  });
});

describe('pruneLinearPrevious', () => {
  it('drops only expired evidence on idle connections', async () => {
    const expired = await linearRoute({ accessExpiresAt: NEAR });
    const kept = await linearRoute({ accessExpiresAt: NEAR });
    const running = await linearRoute({ accessExpiresAt: NEAR });
    for (const { routeId } of [expired, kept, running])
      await resolve(routeId, refresher().refresh);
    const later = new Date(AT.getTime() + LINEAR_PREVIOUS_CREDENTIALS_MS);
    await db
      .update(destinationConnections)
      .set({
        previousCredentialsExpiresAt: new Date(AT.getTime() + 999 * MINUTE),
      })
      .where(eq(destinationConnections.id, kept.connectionId));
    await db
      .update(destinationConnections)
      .set({
        refreshState: 'uncertain',
        refreshToken: randomUUID(),
        refreshStartedAt: AT,
        refreshClaimRevision: 1,
      })
      .where(eq(destinationConnections.id, running.connectionId));
    expect(await pruneLinearPrevious(db, later)).toBe(1);
    expect(
      (await connection(expired.connectionId)).previousCredentials,
    ).toBeNull();
    expect(
      (await connection(kept.connectionId)).previousCredentials,
    ).not.toBeNull();
    expect(
      (await connection(running.connectionId)).previousCredentials,
    ).not.toBeNull();
  });
});
