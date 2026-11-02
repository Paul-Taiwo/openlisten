import { randomBytes, randomUUID } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { oauthApplicationContext } from '../src/crypto/oauthApplicationContext.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  destinationConnections,
  destinationRequests,
  oauthApplications,
  projects,
  routes,
  workspaces,
} from '../src/db/schema.ts';
import { admitLinearRequest } from '../src/oauth/admitLinearRequest.ts';
import { finishLinearRequest } from '../src/oauth/finishLinearRequest.ts';
import { resolveLinearAccess } from '../src/oauth/resolveLinearAccess.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { seedLinearRoute } from '../src/testing/seedLinearRoute.ts';
import type {
  DbTransaction,
  LinearPermit,
  LinearReceipt,
  LinearRequestOperation,
} from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const HOUR = 3_600_000;
const allow = () => Promise.resolve(true);
const ISSUE = randomUUID();

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
let appId: string;

async function prepared(accessExpiresAt = new Date(Date.now() + HOUR)) {
  const seeded = await seedLinearRoute(db, KEY, {
    workspaceId: DEFAULT_WORKSPACE_ID,
    projectId,
    applicationId: appId,
    accessExpiresAt,
  });
  const ready = await resolveLinearAccess(
    db,
    KEY,
    {
      routeId: seeded.routeId,
      projectId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      now: () => new Date(),
      authorize: allow,
    },
    () => Promise.reject(new Error('no refresh expected')),
  );
  if (ready.status !== 'ready' || ready.binding.connectionId === null)
    throw new Error('not ready');
  const { binding } = ready;
  const connected = {
    ...binding,
    connectionId: ready.binding.connectionId,
    applicationId: appId,
    generation: 1,
    revision: binding.revision ?? 1,
    applicationRevision: binding.applicationRevision ?? 1,
  };
  return {
    ...seeded,
    admit: (
      operation: LinearRequestOperation = 'attachment-lookup',
      authorize: (tx: DbTransaction) => Promise<boolean> = allow,
    ) =>
      admitLinearRequest(db, KEY, {
        binding: connected,
        authorization: ready.authorization,
        expiresAt: ready.expiresAt ?? accessExpiresAt,
        operation,
        issueId: operation === 'team-test' ? null : ISSUE,
        timeoutMs: 10_000,
        authorize,
      }),
  };
}

async function permitFor(
  admit: () => ReturnType<typeof admitLinearRequest>,
): Promise<LinearPermit> {
  const admission = await admit();
  if (admission.status !== 'admitted') throw new Error(admission.reason);
  return admission.permit;
}

async function request(id: string) {
  const [row] = await db
    .select()
    .from(destinationRequests)
    .where(eq(destinationRequests.id, id));
  if (row === undefined) throw new Error('no request');
  return row;
}

const ok = (operation: 'attachment-create'): LinearReceipt => ({
  version: 1,
  operation,
  outcome: 'ok',
});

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
  await db.delete(destinationRequests);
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

describe('admitLinearRequest', () => {
  it('records one running request on the database clock with its deadline budget', async () => {
    const { admit, connectionId, routeId } = await prepared();
    const permit = await permitFor(() => admit('issue-create'));
    const row = await request(permit.requestId);
    expect(row).toMatchObject({
      state: 'running',
      connectionId,
      routeId,
      projectId,
      operation: 'issue-create',
      issueId: ISSUE,
      generation: 1,
      finishedAt: null,
      result: null,
    });
    expect(row.deadlineAt.getTime() - row.admittedAt.getTime()).toBe(15_000);
    expect(permit.dispatchBy.getTime() - row.admittedAt.getTime()).toBe(5000);
    expect(permit.authorization).toBe('Bearer invented-access');
  });

  it('allows one unresolved request per connection, with no row for the refused caller', async () => {
    const { admit } = await prepared();
    await permitFor(() => admit());
    expect(await admit('issue-lookup')).toEqual({
      status: 'withdrawn',
      reason: 'request-busy',
    });
    expect(await db.select().from(destinationRequests)).toHaveLength(1);
  });

  it('refuses closure, refresh, a changed binding, the app, authority, the workspace and short tokens', async () => {
    const cases: [string, (connectionId: string) => Promise<unknown>][] = [
      [
        'admission-closed',
        (id) =>
          db
            .update(destinationConnections)
            .set({ admissionClosedAt: new Date(), admissionClosedRevision: 1 })
            .where(eq(destinationConnections.id, id)),
      ],
      [
        'refresh-busy',
        (id) =>
          db
            .update(destinationConnections)
            .set({
              refreshState: 'running',
              refreshToken: randomUUID(),
              refreshStartedAt: new Date(),
              refreshClaimRevision: 1,
            })
            .where(eq(destinationConnections.id, id)),
      ],
      [
        'lost',
        (id) =>
          db
            .update(destinationConnections)
            .set({ revision: 5 })
            .where(eq(destinationConnections.id, id)),
      ],
      [
        'paused-app',
        () =>
          db
            .update(oauthApplications)
            .set({ enabled: false })
            .where(eq(oauthApplications.id, appId)),
      ],
    ];
    for (const [reason, change] of cases) {
      await db
        .update(oauthApplications)
        .set({ enabled: true })
        .where(eq(oauthApplications.id, appId));
      const { admit, connectionId } = await prepared();
      await change(connectionId);
      expect(await admit()).toEqual({ status: 'withdrawn', reason });
    }
    await db
      .update(oauthApplications)
      .set({ enabled: true })
      .where(eq(oauthApplications.id, appId));
    const scoped = await prepared();
    expect(
      await scoped.admit('attachment-lookup', () => Promise.resolve(false)),
    ).toEqual({ status: 'withdrawn', reason: 'scope' });
    await db
      .update(workspaces)
      .set({ status: 'suspended' })
      .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
    expect(await scoped.admit()).toEqual({
      status: 'withdrawn',
      reason: 'workspace',
    });
    await db
      .update(workspaces)
      .set({ status: 'active' })
      .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
    const short = await prepared(new Date(Date.now() + 6 * 60_000));
    await db
      .update(destinationConnections)
      .set({ accessExpiresAt: new Date(Date.now() + 10_000) })
      .where(eq(destinationConnections.id, short.connectionId));
    const nearly = await admitLinearRequest(db, KEY, {
      binding: {
        routeId: short.routeId,
        projectId,
        workspaceId: DEFAULT_WORKSPACE_ID,
        teamId: 'team-1',
        connectionId: short.connectionId,
        applicationId: appId,
        generation: 1,
        revision: 1,
        applicationRevision: 1,
      },
      authorization: 'Bearer invented-access',
      expiresAt: new Date(Date.now() + 10_000),
      operation: 'attachment-lookup',
      issueId: ISSUE,
      timeoutMs: 10_000,
      authorize: allow,
    });
    expect(nearly).toEqual({ status: 'withdrawn', reason: 'short-lifetime' });
    expect(await db.select().from(destinationRequests)).toEqual([]);
  });

  it('keeps refresh from rotating under an unresolved request or a closed connection', async () => {
    const near = new Date(Date.now() + 60_000);
    const busy = await prepared(new Date(Date.now() + HOUR));
    await permitFor(() => busy.admit());
    await db
      .update(destinationConnections)
      .set({ accessExpiresAt: near })
      .where(eq(destinationConnections.id, busy.connectionId));
    const refreshes: unknown[] = [];
    const resolve = (routeId: string) =>
      resolveLinearAccess(
        db,
        KEY,
        {
          routeId,
          projectId,
          workspaceId: DEFAULT_WORKSPACE_ID,
          now: () => new Date(),
          authorize: allow,
        },
        (grant) => {
          refreshes.push(grant);
          return Promise.resolve({ kind: 'retry' });
        },
      );
    expect(await resolve(busy.routeId)).toMatchObject({
      reason: 'request-busy',
    });
    const closed = await prepared();
    await db
      .update(destinationConnections)
      .set({ admissionClosedAt: new Date(), admissionClosedRevision: 1 })
      .where(eq(destinationConnections.id, closed.connectionId));
    expect(await resolve(closed.routeId)).toMatchObject({
      reason: 'admission-closed',
    });
    expect(refreshes).toEqual([]);
  });
});

describe('finishLinearRequest', () => {
  it('records the receipt and the owned accounting in one transaction', async () => {
    const { admit } = await prepared();
    const permit = await permitFor(() => admit('attachment-create'));
    let inside = false;
    expect(
      await finishLinearRequest(db, permit, ok('attachment-create'), (tx) => {
        inside = true;
        return tx
          .select({ id: destinationRequests.id })
          .from(destinationRequests)
          .then(() => 'recorded' as const);
      }),
    ).toBe('finished');
    expect(inside).toBe(true);
    const row = await request(permit.requestId);
    expect(row).toMatchObject({
      state: 'finished',
      result: { receipt: ok('attachment-create'), accounting: 'recorded' },
    });
    expect(row.finishedAt).not.toBeNull();
    expect(
      await finishLinearRequest(db, permit, ok('attachment-create'), null),
    ).toBe('lost');
  });

  it('keeps the request blocking when accounting fails, and reports a fenced accounting write', async () => {
    const { admit } = await prepared();
    const permit = await permitFor(() => admit('attachment-create'));
    await expect(
      finishLinearRequest(db, permit, ok('attachment-create'), () =>
        Promise.reject(new Error('accounting failed')),
      ),
    ).rejects.toThrow('accounting failed');
    expect((await request(permit.requestId)).state).toBe('running');
    expect(
      await finishLinearRequest(db, permit, ok('attachment-create'), () =>
        Promise.resolve('fenced'),
      ),
    ).toBe('fenced');
    expect(await request(permit.requestId)).toMatchObject({
      state: 'finished',
      result: { accounting: 'fenced' },
    });
  });

  it('lets only the exact owner finish, including a late result after uncertainty', async () => {
    const { admit } = await prepared();
    const permit = await permitFor(() => admit('issue-create'));
    const stranger = { ...permit, owner: randomUUID() };
    const unknown: LinearReceipt = {
      version: 1,
      operation: 'issue-create',
      outcome: 'unknown',
    };
    expect(await finishLinearRequest(db, stranger, unknown, null)).toBe('lost');
    expect(await finishLinearRequest(db, permit, unknown, null)).toBe(
      'uncertain',
    );
    expect(await request(permit.requestId)).toMatchObject({
      state: 'uncertain',
      owner: permit.owner,
      finishedAt: null,
    });
    const created: LinearReceipt = {
      version: 1,
      operation: 'issue-create',
      outcome: 'ok',
      issue: { id: 'issue-9', url: 'https://linear.app/northwind/issue/PAY-9' },
    };
    expect(await finishLinearRequest(db, stranger, created, null)).toBe('lost');
    expect(await finishLinearRequest(db, permit, unknown, null)).toBe('lost');
    expect(await finishLinearRequest(db, permit, created, null)).toBe(
      'finished',
    );
  });

  it('finishes an admitted request after admission closes', async () => {
    const { admit, connectionId } = await prepared();
    const permit = await permitFor(() => admit('attachment-create'));
    await db
      .update(destinationConnections)
      .set({ admissionClosedAt: new Date(), admissionClosedRevision: 1 })
      .where(eq(destinationConnections.id, connectionId));
    expect(
      await finishLinearRequest(db, permit, ok('attachment-create'), null),
    ).toBe('finished');
  });

  it('refuses receipts that do not fit the request or its operation', async () => {
    const { admit } = await prepared();
    const read = await permitFor(() => admit('issue-lookup'));
    const invalid = [
      { version: 1, operation: 'issue-lookup', outcome: 'unknown' },
      {
        version: 1,
        operation: 'issue-lookup',
        outcome: 'rejected',
        status: 400,
      },
      {
        version: 1,
        operation: 'issue-create',
        outcome: 'read-failed',
        status: null,
      },
      {
        version: 1,
        operation: 'issue-lookup',
        outcome: 'ok',
        issue: { id: 'issue-9', url: 'https://linear.app.evil.test/x' },
      },
      {
        version: 1,
        operation: 'issue-lookup',
        outcome: 'ok',
        issue: { id: 'issue-9', url: 'https://user:pw@linear.app/x' },
      },
      {
        version: 1,
        operation: 'issue-lookup',
        outcome: 'ok',
        issue: null,
        authorization: 'Bearer invented-access',
      },
    ];
    for (const receipt of invalid)
      await expect(
        finishLinearRequest(db, read, receipt as LinearReceipt, null),
      ).rejects.toThrow();
    await expect(
      finishLinearRequest(db, read, ok('attachment-create'), null),
    ).rejects.toThrow('does not match');
    await expect(
      finishLinearRequest(
        db,
        await permitFor(async () => {
          await finishLinearRequest(
            db,
            read,
            {
              version: 1,
              operation: 'issue-lookup',
              outcome: 'ok',
              issue: null,
            },
            null,
          );
          return admit('issue-create');
        }),
        { version: 1, operation: 'issue-create', outcome: 'unknown' },
        () => Promise.resolve('recorded'),
      ),
    ).rejects.toThrow('no accounting');
    expect((await request(read.requestId)).state).toBe('finished');
  });
});

describe('admission clock', () => {
  it('samples the clock after the lock wait, so a wait cannot spend the token headroom', async () => {
    const { routeId, connectionId } = await seedLinearRoute(db, KEY, {
      workspaceId: DEFAULT_WORKSPACE_ID,
      projectId,
      applicationId: appId,
      accessExpiresAt: new Date(Date.now() + HOUR),
    });
    const binding = {
      routeId,
      projectId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      teamId: 'team-1',
      connectionId,
      applicationId: appId,
      generation: 1,
      revision: 1,
      applicationRevision: 1,
    };
    const timeoutMs = 1000;
    const budget = timeoutMs + 5000;
    const holdMs = 1500;
    const admitAfterHold = async (headroom: number) => {
      let release: () => void = () => undefined;
      let held = false;
      const holder = db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`destination-connection:${connectionId}`}, 0))`,
        );
        held = true;
        await new Promise<void>((done) => {
          release = done;
        });
      });
      await expect.poll(() => held).toBe(true);
      const started = Date.now();
      const admission = admitLinearRequest(db, KEY, {
        binding,
        authorization: 'Bearer invented-access',
        expiresAt: new Date(started + budget + headroom),
        operation: 'attachment-lookup',
        issueId: ISSUE,
        timeoutMs,
        authorize: allow,
      });
      setTimeout(() => {
        release();
      }, holdMs);
      await holder;
      return { started, result: await admission };
    };
    const tight = await admitAfterHold(holdMs / 2);
    expect(tight.result).toEqual({
      status: 'withdrawn',
      reason: 'short-lifetime',
    });
    expect(await db.select().from(destinationRequests)).toEqual([]);
    const roomy = await admitAfterHold(holdMs * 4);
    if (roomy.result.status !== 'admitted') throw new Error('not admitted');
    const row = await request(roomy.result.permit.requestId);
    expect(row.admittedAt.getTime()).toBeGreaterThanOrEqual(
      roomy.started + holdMs - 50,
    );
    expect(row.deadlineAt.getTime() - row.admittedAt.getTime()).toBe(budget);
    expect(
      roomy.result.permit.dispatchBy.getTime() - row.admittedAt.getTime(),
    ).toBe(5000);
  });
});
