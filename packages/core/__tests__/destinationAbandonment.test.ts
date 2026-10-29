import { randomBytes, randomUUID } from 'node:crypto';

import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_WORKSPACE_ID,
  DESTINATION_ABANDONED,
  DESTINATION_CREDENTIALS_PURPOSE,
  DESTINATION_EVIDENCE_DISPOSED,
  DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE,
  LINEAR_ABANDONED_EVIDENCE_MS,
  LINEAR_RECEIPT_PRUNE_BATCH,
  LINEAR_RECEIPT_RETENTION_MS,
  LINEAR_REFRESH_SKEW_MS,
} from '../src/constants.ts';
import { abandonedCredentialsContext } from '../src/crypto/abandonedCredentialsContext.ts';
import { decryptBound } from '../src/crypto/decryptBound.ts';
import { destinationCredentialsContext } from '../src/crypto/destinationCredentialsContext.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { oauthApplicationContext } from '../src/crypto/oauthApplicationContext.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  destinationAbandonments,
  destinationConnections,
  destinationRequests,
  oauthApplications,
  projects,
  providerCleanup,
  routes,
  securityEvents,
  users,
} from '../src/db/schema.ts';
import { abandonDestination } from '../src/oauth/abandonDestination.ts';
import { finishLinearRequest } from '../src/oauth/finishLinearRequest.ts';
import { pruneAbandonedEvidence } from '../src/oauth/pruneAbandonedEvidence.ts';
import { pruneFinishedRequests } from '../src/oauth/pruneFinishedRequests.ts';
import { recordLateRefresh } from '../src/oauth/recordLateRefresh.ts';
import { removeDestination } from '../src/oauth/removeDestination.ts';
import { resolveLinearAccess } from '../src/oauth/resolveLinearAccess.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { seedLinearRoute } from '../src/testing/seedLinearRoute.ts';
import type {
  LinearClaim,
  LinearPermit,
  LinearRefreshOutcome,
} from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const allow = () => Promise.resolve(true);
const granted: LinearRefreshOutcome = {
  kind: 'granted',
  accessToken: 'invented-late-access',
  refreshToken: 'invented-late-refresh',
  expiresInSeconds: 86_399,
  scopes: ['read', 'issues:create'],
};

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
let actorId: string;
let appId: string;

const linearRoute = (accessExpiresAt = new Date(Date.now() + 3_600_000)) =>
  seedLinearRoute(db, KEY, {
    workspaceId: DEFAULT_WORKSPACE_ID,
    projectId,
    applicationId: appId,
    accessExpiresAt,
  });

const disconnect = (routeId: string) =>
  db.transaction((tx) =>
    removeDestination(tx, KEY, {
      routeId,
      projectId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      actorId,
      now: new Date(),
      authorizeConnected: allow,
    }),
  );

const abandon = (
  routeId: string,
  options: { acknowledged?: boolean; authorized?: boolean } = {},
) =>
  db.transaction((tx) =>
    abandonDestination(tx, KEY, {
      routeId,
      projectId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      actorId,
      acknowledged: options.acknowledged ?? true,
      authorizeConnected: () => Promise.resolve(options.authorized ?? true),
    }),
  );

async function request(
  seeded: { routeId: string; connectionId: string },
  state: 'running' | 'uncertain',
  deadlineAt: Date,
) {
  const owner = randomUUID();
  const [row] = await db
    .insert(destinationRequests)
    .values({
      owner,
      connectionId: seeded.connectionId,
      projectId,
      routeId: seeded.routeId,
      generation: 1,
      connectionRevision: 1,
      applicationId: appId,
      operation: 'issue-create',
      issueId: randomUUID(),
      state,
      admittedAt: new Date(deadlineAt.getTime() - 15_000),
      deadlineAt,
      result:
        state === 'running'
          ? null
          : {
              receipt: {
                version: 1,
                operation: 'issue-create',
                outcome: 'unknown',
              },
              accounting: 'none',
            },
    })
    .returning();
  if (row === undefined) throw new Error('no request');
  return row;
}

async function connectionOf(id: string) {
  const [row] = await db
    .select()
    .from(destinationConnections)
    .where(eq(destinationConnections.id, id));
  if (row === undefined) throw new Error('no connection');
  return row;
}

async function evidenceOf(connectionId: string) {
  const [row] = await db
    .select()
    .from(destinationAbandonments)
    .where(eq(destinationAbandonments.connectionId, connectionId));
  return row;
}

const roleContext = (
  role: Parameters<typeof abandonedCredentialsContext>[0],
  connectionId: string,
) =>
  abandonedCredentialsContext(
    role,
    DEFAULT_WORKSPACE_ID,
    projectId,
    connectionId,
    1,
  );

async function nothingWritten(seeded: {
  routeId: string;
  connectionId: string;
}) {
  expect(
    await db.select().from(routes).where(eq(routes.id, seeded.routeId)),
  ).toHaveLength(1);
  const row = await connectionOf(seeded.connectionId);
  expect(row.state).toBe('active');
  expect(row.abandonedAt).toBeNull();
  expect(row.credentials).not.toBeNull();
  expect(await evidenceOf(seeded.connectionId)).toBeUndefined();
  expect(
    await db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.operation, DESTINATION_ABANDONED)),
  ).toEqual([]);
}

async function refreshHeld(
  routeId: string,
  during: () => Promise<LinearRefreshOutcome>,
) {
  return resolveLinearAccess(
    db,
    KEY,
    {
      routeId,
      projectId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      now: () => new Date(),
      authorize: allow,
    },
    during,
  );
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Z',
    })
    .returning({ id: projects.id });
  projectId = project?.id ?? '';
});

beforeEach(async () => {
  await db.delete(destinationAbandonments);
  await db.delete(destinationRequests);
  await db.delete(securityEvents);
  await db.delete(providerCleanup);
  await db.delete(routes);
  await db.delete(destinationConnections);
  await db.delete(oauthApplications);
  await db.delete(users);
  const [actor] = await db
    .insert(users)
    .values({
      email: `${randomUUID()}@example.test`,
      passwordHash: 'unused',
      superAdmin: true,
      passwordChangedAt: new Date(),
    })
    .returning({ id: users.id });
  actorId = actor?.id ?? '';
  appId = randomUUID();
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
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('abandonDestination refusals', () => {
  it('writes nothing without acknowledgement, authority, closure or unresolved work', async () => {
    const seeded = await linearRoute();
    await request(seeded, 'uncertain', new Date(Date.now() - 1000));
    expect(await abandon(seeded.routeId, { acknowledged: false })).toBe(
      'unacknowledged',
    );
    expect(await abandon(seeded.routeId)).toBe('not-closed');
    await nothingWritten(seeded);
    expect(await disconnect(seeded.routeId)).toBe('needs-resolution');
    expect(await abandon(seeded.routeId, { authorized: false })).toBe(
      'refused',
    );
    const busy = await linearRoute();
    await request(busy, 'running', new Date(Date.now() + 60_000));
    expect(await disconnect(busy.routeId)).toBe('busy');
    expect(await abandon(busy.routeId)).toBe('not-unresolved');
    expect(await evidenceOf(seeded.connectionId)).toBeUndefined();
    expect(await evidenceOf(busy.connectionId)).toBeUndefined();
  });

  it.each([
    {
      name: 'the current purpose',
      purpose: DESTINATION_CREDENTIALS_PURPOSE,
      generation: 1,
      otherConnection: false,
    },
    {
      name: 'the next generation',
      purpose: DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE,
      generation: 2,
      otherConnection: false,
    },
    {
      name: 'another connection',
      purpose: DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE,
      generation: 1,
      otherConnection: true,
    },
  ])(
    'refuses previous credentials sealed for $name and writes nothing',
    async ({ purpose, generation, otherConnection }) => {
      const seeded = await linearRoute();
      const other = await linearRoute();
      await request(seeded, 'uncertain', new Date(Date.now() - 1000));
      await db
        .update(destinationConnections)
        .set({
          previousCredentials: encryptBound(
            JSON.stringify({
              version: 1,
              accessToken: 'invented-old-access',
              refreshToken: 'invented-old-refresh',
              scopes: ['read', 'issues:create'],
              accessExpiresAt: new Date(Date.now() - 60_000).toISOString(),
            }),
            KEY,
            destinationCredentialsContext(
              purpose,
              DEFAULT_WORKSPACE_ID,
              projectId,
              otherConnection ? other.connectionId : seeded.connectionId,
              generation,
            ),
          ),
          previousCredentialsExpiresAt: new Date(Date.now() + 60_000),
        })
        .where(eq(destinationConnections.id, seeded.connectionId));
      await disconnect(seeded.routeId);
      const [before] = await db
        .select()
        .from(destinationConnections)
        .where(eq(destinationConnections.id, seeded.connectionId));
      expect(await abandon(seeded.routeId)).toBe('unreadable');
      await nothingWritten(seeded);
      expect(
        (
          await db
            .select()
            .from(destinationConnections)
            .where(eq(destinationConnections.id, seeded.connectionId))
        )[0],
      ).toEqual(before);
      expect(await db.select().from(providerCleanup)).toEqual([]);
    },
  );

  it('fails closed when the stored sign-in cannot be opened and re-sealed', async () => {
    for (const field of ['credentials', 'previousCredentials'] as const) {
      const seeded = await linearRoute();
      await request(seeded, 'uncertain', new Date(Date.now() - 1000));
      await disconnect(seeded.routeId);
      await db
        .update(destinationConnections)
        .set(
          field === 'credentials'
            ? { credentials: 'v2.not.sealed' }
            : {
                previousCredentials: 'v2.not.sealed',
                previousCredentialsExpiresAt: new Date(Date.now() + 60_000),
              },
        )
        .where(eq(destinationConnections.id, seeded.connectionId));
      expect(await abandon(seeded.routeId)).toBe('unreadable');
      await nothingWritten(seeded);
      expect(await db.select().from(providerCleanup)).toEqual([]);
    }
  });

  it('rolls back the snapshot, removal and audit together', async () => {
    const seeded = await linearRoute();
    await request(seeded, 'uncertain', new Date(Date.now() - 1000));
    await disconnect(seeded.routeId);
    await expect(
      db.transaction(async (tx) => {
        await abandonDestination(tx, KEY, {
          routeId: seeded.routeId,
          projectId,
          workspaceId: DEFAULT_WORKSPACE_ID,
          actorId,
          acknowledged: true,
          authorizeConnected: allow,
        });
        throw new Error('rolled back');
      }),
    ).rejects.toThrow('rolled back');
    await nothingWritten(seeded);
  });
});

describe('abandonDestination', () => {
  it('snapshots the exact unresolved request, quarantines the sign-in by role and removes locally', async () => {
    const seeded = await linearRoute();
    const unresolved = await request(
      seeded,
      'uncertain',
      new Date(Date.now() - 1000),
    );
    const previousPayload = {
      version: 1,
      accessToken: 'invented-old-access',
      refreshToken: 'invented-old-refresh',
      scopes: ['read', 'issues:create'],
      accessExpiresAt: new Date(Date.now() - 60_000).toISOString(),
    };
    await db
      .update(destinationConnections)
      .set({
        previousCredentials: encryptBound(
          JSON.stringify(previousPayload),
          KEY,
          destinationCredentialsContext(
            DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE,
            DEFAULT_WORKSPACE_ID,
            projectId,
            seeded.connectionId,
            1,
          ),
        ),
        previousCredentialsExpiresAt: new Date(Date.now() + 60_000),
      })
      .where(eq(destinationConnections.id, seeded.connectionId));
    await disconnect(seeded.routeId);
    expect(await abandon(seeded.routeId)).toBe('abandoned');
    const evidence = await evidenceOf(seeded.connectionId);
    if (
      evidence === undefined ||
      evidence.initialCurrent === null ||
      evidence.initialPrevious === null
    )
      throw new Error('evidence missing');
    expect(evidence).toMatchObject({
      routeId: seeded.routeId,
      actorUserId: actorId,
      generation: 1,
      admissionClosedRevision: 2,
      applicationId: appId,
      refreshState: 'idle',
      refreshOwner: null,
      requestId: unresolved.id,
      requestState: 'uncertain',
      requestOperation: 'issue-create',
      requestDeadlineAt: unresolved.deadlineAt,
      lateRefreshOutcome: null,
      credentialsDisposedAt: null,
    });
    expect(
      evidence.credentialsDisposeAfter.getTime() -
        evidence.acknowledgedAt.getTime(),
    ).toBe(LINEAR_ABANDONED_EVIDENCE_MS);
    expect(
      JSON.parse(
        decryptBound(
          evidence.initialCurrent,
          KEY,
          roleContext('initial-current', seeded.connectionId),
        ),
      ),
    ).toMatchObject({ accessToken: 'invented-access' });
    expect(
      JSON.parse(
        decryptBound(
          evidence.initialPrevious,
          KEY,
          roleContext('initial-previous', seeded.connectionId),
        ),
      ),
    ).toEqual(previousPayload);
    expect(() =>
      decryptBound(
        evidence.initialCurrent ?? '',
        KEY,
        roleContext('initial-previous', seeded.connectionId),
      ),
    ).toThrow();
    const row = await connectionOf(seeded.connectionId);
    expect(row).toMatchObject({
      state: 'disconnected',
      abandonedBy: actorId,
      credentials: null,
      previousCredentials: null,
      refreshState: 'idle',
    });
    expect(row.abandonedAt).not.toBeNull();
    expect(
      await db.select().from(routes).where(eq(routes.id, seeded.routeId)),
    ).toEqual([]);
    const [kept] = await db
      .select()
      .from(destinationRequests)
      .where(eq(destinationRequests.id, unresolved.id));
    expect(kept).toMatchObject({ state: 'uncertain', owner: unresolved.owner });
    const [cleanup] = await db.select().from(providerCleanup);
    expect(cleanup).toMatchObject({ provider: 'linear', payload: null });
    const audit = await db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.operation, DESTINATION_ABANDONED));
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain('invented');
  });

  it('lets the exact owner record a late request result, which keeps the abandonment marker after user deletion', async () => {
    const seeded = await linearRoute();
    const unresolved = await request(
      seeded,
      'uncertain',
      new Date(Date.now() - 1000),
    );
    await disconnect(seeded.routeId);
    expect(await abandon(seeded.routeId)).toBe('abandoned');
    const permit: LinearPermit = {
      requestId: unresolved.id,
      owner: unresolved.owner,
      routeId: seeded.routeId,
      connectionId: seeded.connectionId,
      generation: 1,
      operation: 'issue-create',
      dispatchBy: new Date(),
      authorization: 'Bearer invented-access',
    };
    expect(
      await finishLinearRequest(
        db,
        permit,
        {
          version: 1,
          operation: 'issue-create',
          outcome: 'ok',
          issue: {
            id: 'issue-9',
            url: 'https://linear.app/northwind/issue/PAY-9',
          },
        },
        null,
      ),
    ).toBe('finished');
    await db.delete(users).where(eq(users.id, actorId));
    const row = await connectionOf(seeded.connectionId);
    expect(row.abandonedAt).not.toBeNull();
    expect(row.abandonedBy).toBeNull();
    expect((await evidenceOf(seeded.connectionId))?.actorUserId).toBeNull();
  });

  it('abandons a closed connection whose only unresolved work is a running refresh', async () => {
    const seeded = await linearRoute(
      new Date(Date.now() + LINEAR_REFRESH_SKEW_MS - 60_000),
    );
    const claimed: { owner: string | null } = { owner: null };
    await refreshHeld(seeded.routeId, async () => {
      const row = await connectionOf(seeded.connectionId);
      claimed.owner = row.refreshToken;
      expect(await disconnect(seeded.routeId)).toBe('needs-resolution');
      expect(await abandon(seeded.routeId)).toBe('abandoned');
      return granted;
    }).then((result) => {
      expect(result).toEqual({ status: 'unavailable', reason: 'abandoned' });
    });
    const evidence = await evidenceOf(seeded.connectionId);
    expect(evidence).toMatchObject({
      refreshState: 'running',
      refreshOwner: claimed.owner,
      refreshClaimRevision: 2,
      requestId: null,
      lateRefreshOutcome: 'granted',
    });
    expect(
      JSON.parse(
        decryptBound(
          evidence?.lateCurrent ?? '',
          KEY,
          roleContext('late-current', seeded.connectionId),
        ),
      ),
    ).toMatchObject({ accessToken: 'invented-late-access' });
    expect(
      JSON.parse(
        decryptBound(
          evidence?.latePrevious ?? '',
          KEY,
          roleContext('late-previous', seeded.connectionId),
        ),
      ),
    ).toMatchObject({ accessToken: 'invented-access' });
    expect(await connectionOf(seeded.connectionId)).toMatchObject({
      state: 'disconnected',
      credentials: null,
      admissionClosedRevision: 3,
    });
  });

  it('snapshots the original claim identity when the refresh went uncertain before closure', async () => {
    const seeded = await linearRoute(
      new Date(Date.now() + LINEAR_REFRESH_SKEW_MS - 60_000),
    );
    expect(
      await refreshHeld(seeded.routeId, () =>
        Promise.resolve({ kind: 'uncertain' }),
      ),
    ).toMatchObject({ reason: 'refresh-uncertain' });
    expect(await connectionOf(seeded.connectionId)).toMatchObject({
      refreshState: 'uncertain',
      refreshClaimRevision: 2,
      revision: 3,
    });
    expect(await disconnect(seeded.routeId)).toBe('needs-resolution');
    expect(await abandon(seeded.routeId)).toBe('abandoned');
    expect(await evidenceOf(seeded.connectionId)).toMatchObject({
      refreshState: 'uncertain',
      refreshClaimRevision: 2,
      connectionRevision: 4,
      admissionClosedRevision: 4,
    });
  });
});

describe('late refresh evidence and disposal', () => {
  async function abandonedRefresh() {
    const seeded = await linearRoute(
      new Date(Date.now() + LINEAR_REFRESH_SKEW_MS - 60_000),
    );
    const held: { claim: LinearClaim | null } = { claim: null };
    await refreshHeld(seeded.routeId, async () => {
      const row = await connectionOf(seeded.connectionId);
      held.claim = {
        binding: {
          routeId: seeded.routeId,
          projectId,
          workspaceId: DEFAULT_WORKSPACE_ID,
          teamId: 'team-1',
          connectionId: seeded.connectionId,
          applicationId: appId,
          generation: 1,
          revision: row.refreshClaimRevision ?? 0,
          applicationRevision: 1,
        },
        owner: row.refreshToken ?? '',
        grant: {
          clientId: 'invented',
          clientSecret: 'invented',
          refreshToken: 'invented-refresh',
        },
        current: {
          version: 1,
          accessToken: 'invented-access',
          refreshToken: 'invented-refresh',
          scopes: ['read', 'issues:create'],
        },
        currentExpiresAt: new Date(),
      };
      await disconnect(seeded.routeId);
      expect(await abandon(seeded.routeId)).toBe('abandoned');
      return { kind: 'retry' };
    });
    await db
      .update(destinationAbandonments)
      .set({ lateRefreshOutcome: null, lateRefreshAt: null })
      .where(eq(destinationAbandonments.connectionId, seeded.connectionId));
    if (held.claim === null) throw new Error('no claim');
    return { seeded, claim: held.claim };
  }
  const late = (claim: LinearClaim, outcome: LinearRefreshOutcome = granted) =>
    db.transaction((tx) =>
      recordLateRefresh(tx, KEY, claim, outcome, new Date()),
    );
  const pastDeadline = (connectionId: string) =>
    db
      .update(destinationAbandonments)
      .set({
        acknowledgedAt: new Date(
          Date.now() - LINEAR_ABANDONED_EVIDENCE_MS - 2000,
        ),
        credentialsDisposeAfter: new Date(Date.now() - 1000),
      })
      .where(eq(destinationAbandonments.connectionId, connectionId));

  it('accepts only the exact owner, claim and application, once', async () => {
    const { seeded, claim } = await abandonedRefresh();
    expect(await late({ ...claim, owner: randomUUID() })).toBe(false);
    expect(
      await late({ ...claim, binding: { ...claim.binding, revision: 3 } }),
    ).toBe(false);
    expect(
      await late({
        ...claim,
        binding: { ...claim.binding, applicationId: randomUUID() },
      }),
    ).toBe(false);
    expect(await late(claim, { kind: 'uncertain' })).toBe(true);
    expect(await late(claim)).toBe(false);
    expect(await evidenceOf(seeded.connectionId)).toMatchObject({
      lateRefreshOutcome: 'uncertain',
      lateCurrent: null,
    });
  });

  it('stores late secrets only before the deadline and never after disposal', async () => {
    const before = await abandonedRefresh();
    expect(await late(before.claim)).toBe(true);
    expect(
      (await evidenceOf(before.seeded.connectionId))?.lateCurrent,
    ).not.toBeNull();

    const overdue = await abandonedRefresh();
    await pastDeadline(overdue.seeded.connectionId);
    expect(await late(overdue.claim)).toBe(true);
    expect(await evidenceOf(overdue.seeded.connectionId)).toMatchObject({
      lateRefreshOutcome: 'granted',
      lateCurrent: null,
      latePrevious: null,
      credentialsDisposedAt: null,
    });

    const disposed = await abandonedRefresh();
    await pastDeadline(disposed.seeded.connectionId);
    expect(await pruneAbandonedEvidence(db)).toBeGreaterThanOrEqual(1);
    const pruned = await evidenceOf(disposed.seeded.connectionId);
    expect(await late(disposed.claim)).toBe(true);
    expect(await evidenceOf(disposed.seeded.connectionId)).toMatchObject({
      lateRefreshOutcome: 'granted',
      lateCurrent: null,
      initialCurrent: null,
      credentialsDisposedAt: pruned?.credentialsDisposedAt,
    });
  });

  it('serializes disposal and a late grant on the evidence row', async () => {
    const { seeded, claim } = await abandonedRefresh();
    await pastDeadline(seeded.connectionId);
    let release: () => void = () => undefined;
    const released = new Promise<void>((done) => {
      release = done;
    });
    let held = false;
    const started: Promise<unknown>[] = [];
    const disposing = db.transaction(async (tx) => {
      await tx
        .select()
        .from(destinationAbandonments)
        .where(eq(destinationAbandonments.connectionId, seeded.connectionId))
        .for('update');
      held = true;
      await released;
      await tx
        .update(destinationAbandonments)
        .set({
          initialCurrent: null,
          initialPrevious: null,
          lateCurrent: null,
          latePrevious: null,
          credentialsDisposedAt: sql`clock_timestamp()`,
        })
        .where(eq(destinationAbandonments.connectionId, seeded.connectionId));
    });
    started.push(disposing);
    let lateWrite: Promise<boolean> | null = null;
    try {
      await expect.poll(() => held).toBe(true);
      lateWrite = late(claim);
      started.push(lateWrite);
      await expect
        .poll(async () => {
          const [row] = await db.execute<{ waiting: number }>(
            sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
          );
          return row?.waiting ?? 0;
        })
        .toBeGreaterThanOrEqual(1);
    } finally {
      release();
      await Promise.allSettled(started);
    }
    await disposing;
    expect(await lateWrite).toBe(true);
    const row = await evidenceOf(seeded.connectionId);
    expect(row).toMatchObject({
      lateRefreshOutcome: 'granted',
      lateCurrent: null,
    });
    expect(row?.credentialsDisposedAt).not.toBeNull();
  });

  it('disposes due evidence with an audit that carries no secrets, keeping the snapshot', async () => {
    const { seeded } = await abandonedRefresh();
    expect(await pruneAbandonedEvidence(db)).toBe(0);
    await pastDeadline(seeded.connectionId);
    expect(await pruneAbandonedEvidence(db)).toBe(1);
    const row = await evidenceOf(seeded.connectionId);
    expect(row).toMatchObject({
      initialCurrent: null,
      initialPrevious: null,
      refreshState: 'running',
    });
    expect(row?.refreshOwner).not.toBeNull();
    expect(row?.credentialsDisposedAt).not.toBeNull();
    const audit = await db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.operation, DESTINATION_EVIDENCE_DISPOSED));
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain('invented');
    expect(await pruneAbandonedEvidence(db)).toBe(0);
  });
});

describe('pruneFinishedRequests', () => {
  const OLD = new Date(Date.now() - LINEAR_RECEIPT_RETENTION_MS - 60_000);
  async function receipt(
    seeded: { routeId: string; connectionId: string },
    state: 'finished' | 'running' | 'uncertain',
    finishedAt: Date,
  ) {
    const [row] = await db
      .insert(destinationRequests)
      .values({
        owner: randomUUID(),
        connectionId: seeded.connectionId,
        projectId,
        routeId: seeded.routeId,
        generation: 1,
        connectionRevision: 1,
        applicationId: appId,
        operation: 'team-test',
        issueId: null,
        state,
        admittedAt: new Date(finishedAt.getTime() - 20_000),
        deadlineAt: new Date(finishedAt.getTime() - 5_000),
        finishedAt: state === 'finished' ? finishedAt : null,
        result:
          state === 'running'
            ? null
            : {
                receipt: {
                  version: 1,
                  operation: 'team-test',
                  outcome: state === 'finished' ? 'ok' : 'read-failed',
                  ...(state === 'finished'
                    ? { found: true }
                    : { status: null }),
                },
                accounting: 'none',
              },
      })
      .returning({ id: destinationRequests.id });
    if (row === undefined) throw new Error('no receipt');
    return row.id;
  }
  const ids = async () =>
    (await db.select({ id: destinationRequests.id }).from(destinationRequests))
      .map(({ id }) => id)
      .sort();

  it('removes only old finished receipts that no abandonment references', async () => {
    const seeded = await linearRoute();
    const old = await receipt(seeded, 'finished', OLD);
    const recent = await receipt(seeded, 'finished', new Date());
    const unresolved = await linearRoute();
    const running = await receipt(unresolved, 'running', OLD);
    const abandoned = await linearRoute();
    const referenced = await receipt(abandoned, 'uncertain', OLD);
    await disconnect(abandoned.routeId);
    expect(await abandon(abandoned.routeId)).toBe('abandoned');
    await db
      .update(destinationRequests)
      .set({
        state: 'finished',
        finishedAt: OLD,
        result: {
          receipt: {
            version: 1,
            operation: 'team-test',
            outcome: 'ok',
            found: true,
          },
          accounting: 'none',
        },
      })
      .where(eq(destinationRequests.id, referenced));
    expect(await pruneFinishedRequests(db)).toBe(1);
    expect(await ids()).toEqual([recent, running, referenced].sort());
    expect(await ids()).not.toContain(old);
  });

  it('skips a locked receipt and stays within its batch', async () => {
    const seeded = await linearRoute();
    for (let index = 0; index < LINEAR_RECEIPT_PRUNE_BATCH + 3; index += 1)
      await receipt(seeded, 'finished', OLD);
    const [first] = await db
      .select({ id: destinationRequests.id })
      .from(destinationRequests)
      .orderBy(asc(destinationRequests.finishedAt), asc(destinationRequests.id))
      .limit(1);
    let release: () => void = () => undefined;
    const released = new Promise<void>((done) => {
      release = done;
    });
    let held = false;
    const holder = db.transaction(async (tx) => {
      await tx
        .select()
        .from(destinationRequests)
        .where(eq(destinationRequests.id, first?.id ?? ''))
        .for('update');
      held = true;
      await released;
    });
    try {
      await expect.poll(() => held).toBe(true);
      expect(await pruneFinishedRequests(db)).toBe(LINEAR_RECEIPT_PRUNE_BATCH);
      expect(await pruneFinishedRequests(db)).toBe(2);
      expect(await ids()).toEqual([first?.id]);
    } finally {
      release();
      await Promise.allSettled([holder]);
    }
    await holder;
    expect(await pruneFinishedRequests(db)).toBe(1);
  });
});
