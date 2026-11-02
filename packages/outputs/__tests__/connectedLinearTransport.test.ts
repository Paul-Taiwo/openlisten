import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  encryptBound,
  resolveLinearAccess,
  runMigrations,
  schema,
  type Db,
} from '@openlisten/core';
import {
  createSingleConnectionDb,
  createTestDatabase,
  seedLinearRoute,
} from '@openlisten/core/testing';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { LINEAR_REQUEST_MARGIN_MS } from '../../core/src/constants.ts';
import { oauthApplicationContext } from '../../core/src/crypto/oauthApplicationContext.ts';
import {
  connectedLinearTransport,
  createLinearIssue,
  LinearUncertainError,
  LinearWithdrawnError,
} from '../src/index.ts';
import { digest, jsonResponse, recordingFetch } from './helpers.ts';

const {
  destinationConnections,
  destinationRequests,
  oauthApplications,
  projects,
  routes,
} = schema;
const KEY = randomBytes(32).toString('base64');
const issue = {
  id: 'issue-1',
  url: 'https://linear.app/northwind/issue/PAY-1/double-debit',
};
const emptyAttachments = { data: { attachmentsForURL: { nodes: [] } } };
const linkedAttachments = {
  data: { attachmentsForURL: { nodes: [{ issue }] } },
};
const emptyRecovery = { data: { issues: { nodes: [] } } };
const foundRecovery = { data: { issues: { nodes: [issue] } } };
const created = { data: { issueCreate: { success: true, issue } } };
const attached = { data: { attachmentCreate: { success: true } } };

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;
let projectId: string;
let appId: string;

function mention() {
  const [first] = digest().mentions;
  if (first === undefined) throw new Error('fixture missing');
  return { project: { id: projectId, name: 'Zuripay' }, mention: first };
}

async function databaseNow() {
  const [clock] = await db.execute<{ now: number }>(
    sql`select (extract(epoch from clock_timestamp()) * 1000)::float8 as now`,
  );
  if (clock === undefined) throw new Error('no database clock');
  return new Date(clock.now);
}

function watchAdmissions() {
  let admittedAt = 0;
  const watched: Db = Object.create(db) as Db;
  watched.transaction = async (...args) => {
    const result = await db.transaction(...args);
    const [latest] = await db
      .select({ at: destinationRequests.admittedAt })
      .from(destinationRequests)
      .orderBy(desc(destinationRequests.admittedAt))
      .limit(1);
    if (latest !== undefined) admittedAt = latest.at.getTime();
    return result;
  };
  return { db: watched, after: (ms: number) => new Date(admittedAt + ms) };
}

async function transport(
  responses: (Response | (() => Promise<Response>))[],
  options: { now?: () => Date; db?: Db } = {},
) {
  const store = options.db ?? db;
  const fixtureStart = await databaseNow();
  const { routeId, connectionId } = await seedLinearRoute(db, KEY, {
    workspaceId: DEFAULT_WORKSPACE_ID,
    projectId,
    applicationId: appId,
    accessExpiresAt: new Date(fixtureStart.getTime() + 3_600_000),
  });
  const ready = await resolveLinearAccess(
    store,
    KEY,
    {
      routeId,
      projectId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      now: () => fixtureStart,
      authorize: () => Promise.resolve(true),
    },
    () => Promise.reject(new Error('no refresh expected')),
  );
  if (ready.status !== 'ready' || ready.binding.connectionId === null)
    throw new Error('not ready');
  const { fetch, calls } = recordingFetch((call, index) => {
    const next = responses[index];
    if (next === undefined) throw new Error('unexpected Linear call');
    return next instanceof Response ? next : next();
  });
  const linear = connectedLinearTransport(
    store,
    KEY,
    {
      binding: {
        ...ready.binding,
        connectionId: ready.binding.connectionId,
        applicationId: appId,
        generation: 1,
        revision: ready.binding.revision ?? 1,
        applicationRevision: ready.binding.applicationRevision ?? 1,
      },
      authorization: ready.authorization,
      expiresAt: ready.expiresAt ?? new Date(),
      authorize: () => Promise.resolve(true),
    },
    { fetch, now: options.now ?? (() => fixtureStart), timeoutMs: 10_000 },
  );
  return { linear, calls, connectionId };
}

const rows = () =>
  db
    .select()
    .from(destinationRequests)
    .orderBy(asc(destinationRequests.admittedAt));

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

describe('connectedLinearTransport', () => {
  it('finishes each held read before the next admission, and settles the terminal step with its accounting', async () => {
    const { linear, calls } = await transport([
      jsonResponse(emptyAttachments),
      jsonResponse(emptyRecovery),
      jsonResponse(created),
      jsonResponse(attached),
    ]);
    const steps: string[][] = [];
    const original = linear.send.bind(linear);
    linear.send = async (...args) => {
      steps.push((await rows()).map((row) => `${row.operation}:${row.state}`));
      return original(...args);
    };
    expect(await createLinearIssue(linear, mention())).toEqual({
      created: true,
      issueUrl: issue.url,
    });
    expect(steps).toEqual([
      [],
      ['attachment-lookup:running'],
      ['attachment-lookup:finished', 'issue-lookup:running'],
      [
        'attachment-lookup:finished',
        'issue-lookup:finished',
        'issue-create:running',
      ],
    ]);
    expect((await rows()).map((row) => row.state)).toEqual([
      'finished',
      'finished',
      'finished',
      'running',
    ]);
    expect(
      await linear.settle(() => Promise.resolve('recorded' as const)),
    ).toBe('finished');
    const finished = await rows();
    expect(finished.map((row) => row.result)).toEqual([
      {
        receipt: {
          version: 1,
          operation: 'attachment-lookup',
          outcome: 'ok',
          linked: null,
        },
        accounting: 'none',
      },
      {
        receipt: {
          version: 1,
          operation: 'issue-lookup',
          outcome: 'ok',
          issue: null,
        },
        accounting: 'none',
      },
      {
        receipt: {
          version: 1,
          operation: 'issue-create',
          outcome: 'ok',
          issue,
        },
        accounting: 'none',
      },
      {
        receipt: { version: 1, operation: 'attachment-create', outcome: 'ok' },
        accounting: 'recorded',
      },
    ]);
    expect(new Set(finished.map((row) => row.issueId)).size).toBe(1);
    expect(JSON.stringify(finished)).not.toContain('invented-access');
    expect(calls).toHaveLength(4);
  });

  it('settles an existing link as the terminal step', async () => {
    const { linear } = await transport([jsonResponse(linkedAttachments)]);
    expect(await createLinearIssue(linear, mention())).toEqual({
      created: false,
      issueUrl: issue.url,
    });
    expect((await rows())[0]?.state).toBe('running');
    expect(await linear.settle(null)).toBe('finished');
    expect((await rows())[0]?.result).toMatchObject({
      receipt: { linked: issue },
    });
  });

  it('finishes a definitive create rejection before admitting its recovery lookup', async () => {
    const { linear, calls } = await transport([
      jsonResponse(emptyAttachments),
      jsonResponse(emptyRecovery),
      jsonResponse(
        {
          errors: [{ message: 'dup', extensions: { code: 'BAD_USER_INPUT' } }],
        },
        400,
      ),
      jsonResponse(foundRecovery),
      jsonResponse(attached),
    ]);
    expect(await createLinearIssue(linear, mention())).toEqual({
      created: false,
      issueUrl: issue.url,
    });
    expect((await rows()).map((row) => row.operation)).toEqual([
      'attachment-lookup',
      'issue-lookup',
      'issue-create',
      'issue-lookup',
      'attachment-create',
    ]);
    expect((await rows())[2]?.result).toMatchObject({
      receipt: { outcome: 'rejected', status: 400 },
    });
    expect(calls).toHaveLength(5);
  });

  it('keeps a create with mixed data and errors, or a server error, uncertain and stops', async () => {
    for (const response of [
      jsonResponse({
        ...created,
        errors: [{ message: 'no', extensions: { code: 'FORBIDDEN' } }],
      }),
      jsonResponse(
        {
          ...created,
          errors: [{ message: 'no', extensions: { code: 'BAD_USER_INPUT' } }],
        },
        400,
      ),
      jsonResponse(
        { ...created, errors: [{ message: 'odd', extensions: { code: 'X' } }] },
        400,
      ),
      jsonResponse(
        { ...created, errors: [{ message: 'no', extensions: null }] },
        400,
      ),
      new Response('{"data": {"issueCreate"', {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
      jsonResponse({}, 503),
    ]) {
      await db.delete(destinationRequests);
      const { linear, calls } = await transport([
        jsonResponse(emptyAttachments),
        jsonResponse(emptyRecovery),
        response,
      ]);
      await expect(createLinearIssue(linear, mention())).rejects.toBeInstanceOf(
        LinearUncertainError,
      );
      expect(calls).toHaveLength(3);
      const create = (await rows())[2];
      expect(create).toMatchObject({
        operation: 'issue-create',
        state: 'uncertain',
        finishedAt: null,
        result: { receipt: { outcome: 'unknown' } },
      });
      expect(await linear.settle(null)).toBe('idle');
    }
  });

  it('settles a terminal mutation rejection with its accounting, keeping it blocking if accounting fails', async () => {
    const forbidden = () =>
      jsonResponse(
        { errors: [{ message: 'no', extensions: { code: 'FORBIDDEN' } }] },
        403,
      );
    const cases: [string, (Response | (() => Promise<Response>))[]][] = [
      [
        'issue-create',
        [
          jsonResponse(emptyAttachments),
          jsonResponse(emptyRecovery),
          forbidden(),
        ],
      ],
      [
        'attachment-create',
        [
          jsonResponse(emptyAttachments),
          jsonResponse(foundRecovery),
          forbidden(),
        ],
      ],
    ];
    for (const [operation, responses] of cases) {
      await db.delete(destinationRequests);
      const { linear, calls, connectionId } = await transport(responses);
      await expect(createLinearIssue(linear, mention())).rejects.toMatchObject({
        status: 403,
      });
      expect(calls).toHaveLength(3);
      const terminal = () =>
        rows().then((all) => all.find((row) => row.operation === operation));
      expect((await terminal())?.state).toBe('running');
      await expect(
        linear.settle(() => Promise.reject(new Error('accounting failed'))),
      ).rejects.toThrow('accounting failed');
      expect((await terminal())?.state).toBe('running');
      expect(
        await linear.settle(async (tx) => {
          await tx
            .update(destinationConnections)
            .set({ updatedAt: new Date() })
            .where(eq(destinationConnections.id, connectionId));
          return operation === 'issue-create' ? 'recorded' : 'fenced';
        }),
      ).toBe(operation === 'issue-create' ? 'finished' : 'fenced');
      expect(await terminal()).toMatchObject({
        state: 'finished',
        result: {
          receipt: { operation, outcome: 'rejected', status: 403 },
          accounting: operation === 'issue-create' ? 'recorded' : 'fenced',
        },
      });
    }
  });

  it('never reads a failed recovery lookup as absence', async () => {
    const { linear, calls } = await transport([
      jsonResponse(emptyAttachments),
      jsonResponse({}, 500),
    ]);
    const error = await createLinearIssue(linear, mention()).catch(
      (caught: unknown) => caught,
    );
    expect(error).not.toBeInstanceOf(LinearUncertainError);
    expect(calls).toHaveLength(2);
    expect((await rows())[1]).toMatchObject({
      operation: 'issue-lookup',
      state: 'finished',
      result: { receipt: { outcome: 'read-failed', status: null } },
    });
  });

  it('stops when its held finish is lost, when admission closes, or when its dispatch window has passed', async () => {
    const owned = await transport([
      jsonResponse(emptyAttachments),
      jsonResponse(emptyRecovery),
    ]);
    const original = owned.linear.send.bind(owned.linear);
    let sends = 0;
    owned.linear.send = async (...args) => {
      sends += 1;
      if (sends === 2)
        await db.update(destinationRequests).set({ owner: randomUUID() });
      return original(...args);
    };
    const stolen = await createLinearIssue(owned.linear, mention()).catch(
      (caught: unknown) => caught,
    );
    expect(stolen).toBeInstanceOf(LinearWithdrawnError);
    expect(stolen).toMatchObject({ reason: 'lost' });
    expect(owned.calls).toHaveLength(1);
    await db.delete(destinationRequests);

    const closing = await transport([jsonResponse(emptyAttachments)]);
    const closingSend = closing.linear.send.bind(closing.linear);
    let closingSends = 0;
    closing.linear.send = async (...args) => {
      closingSends += 1;
      if (closingSends === 2)
        await db
          .update(destinationConnections)
          .set({ admissionClosedAt: new Date(), admissionClosedRevision: 1 })
          .where(eq(destinationConnections.id, closing.connectionId));
      return closingSend(...args);
    };
    const closed = await createLinearIssue(closing.linear, mention()).catch(
      (caught: unknown) => caught,
    );
    expect(closed).toMatchObject({ reason: 'admission-closed' });
    expect(closing.calls).toHaveLength(1);
    expect((await rows()).map((row) => row.state)).toEqual(['finished']);
    await db.delete(destinationRequests);

    const lateWatch = watchAdmissions();
    const late = await transport([], {
      db: lateWatch.db,
      now: () => lateWatch.after(LINEAR_REQUEST_MARGIN_MS + 60_000),
    });
    const resumed = await createLinearIssue(late.linear, mention()).catch(
      (caught: unknown) => caught,
    );
    expect(resumed).toMatchObject({ reason: 'dispatch-expired' });
    expect(late.calls).toHaveLength(0);
    expect((await rows())[0]).toMatchObject({
      state: 'finished',
      result: { receipt: { outcome: 'unsent' } },
    });
  });

  it.each([
    { offset: 0, sent: true },
    { offset: 1, sent: false },
  ])(
    '$offset ms past the real admitted deadline, sends: $sent',
    async ({ offset, sent }) => {
      const watch = watchAdmissions();
      const timed = await transport([jsonResponse(linkedAttachments)], {
        db: watch.db,
        now: () => watch.after(LINEAR_REQUEST_MARGIN_MS + offset),
      });
      const outcome = await createLinearIssue(timed.linear, mention()).catch(
        (caught: unknown) => caught,
      );
      expect(timed.calls).toHaveLength(sent ? 1 : 0);
      if (sent)
        expect(outcome).toEqual({ created: false, issueUrl: issue.url });
      else {
        expect(outcome).toMatchObject({ reason: 'dispatch-expired' });
        expect((await rows())[0]).toMatchObject({
          state: 'finished',
          result: { receipt: { outcome: 'unsent' } },
        });
      }
    },
  );

  it('never treats a request past its deadline as drained', async () => {
    const held = await transport([jsonResponse(linkedAttachments)]);
    await createLinearIssue(held.linear, mention());
    await db.update(destinationRequests).set({
      admittedAt: new Date(Date.now() - 120_000),
      deadlineAt: new Date(Date.now() - 60_000),
    });
    const { admitLinearRequest } = await import('@openlisten/core');
    const ready = await resolveLinearAccess(
      db,
      KEY,
      {
        routeId: (await db.select().from(routes))[0]?.id ?? '',
        projectId,
        workspaceId: DEFAULT_WORKSPACE_ID,
        now: () => new Date(),
        authorize: () => Promise.resolve(true),
      },
      () => Promise.reject(new Error('no refresh expected')),
    );
    if (ready.status !== 'ready' || ready.binding.connectionId === null)
      throw new Error('not ready');
    expect(
      await admitLinearRequest(db, KEY, {
        binding: {
          ...ready.binding,
          connectionId: ready.binding.connectionId,
          applicationId: appId,
          generation: 1,
          revision: 1,
          applicationRevision: 1,
        },
        authorization: ready.authorization,
        expiresAt: ready.expiresAt ?? new Date(),
        operation: 'attachment-lookup',
        issueId: randomUUID(),
        timeoutMs: 10_000,
        authorize: () => Promise.resolve(true),
      }),
    ).toEqual({ status: 'withdrawn', reason: 'request-busy' });
    expect((await rows())[0]?.state).toBe('running');
  });

  it('runs resolution, admission, network, finish and real accounting on a single pooled connection', async () => {
    const single = createSingleConnectionDb(testDb.url);
    try {
      const { linear, connectionId } = await transport(
        [
          jsonResponse(emptyAttachments),
          jsonResponse(emptyRecovery),
          jsonResponse(created),
          jsonResponse(attached),
        ],
        { db: single },
      );
      await createLinearIssue(linear, mention());
      expect(
        await linear.settle(async (tx) => {
          await tx
            .update(destinationConnections)
            .set({ updatedAt: new Date() })
            .where(eq(destinationConnections.id, connectionId));
          return 'recorded';
        }),
      ).toBe('finished');
      expect((await rows()).every((row) => row.state === 'finished')).toBe(
        true,
      );
    } finally {
      await single.$client.end();
    }
  });
});
