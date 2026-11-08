import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createLogger,
  encryptBound,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import {
  createSingleConnectionDb,
  createTestDatabase,
  seedLinearRoute,
  testConfig,
  testEnv,
} from '@openlisten/core/testing';
import {
  addRoute,
  connectedLinearTransport,
  createManualLinearIssue,
  refreshLinearGrant,
} from '@openlisten/outputs';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { oauthApplicationContext } from '../../../packages/core/src/crypto/oauthApplicationContext.ts';
import { alertsJob as runAlerts } from '../src/alerts/alertsJob.ts';
import type { AlertsDeps, OutputClient } from '../src/types.ts';

const {
  batchExecutions,
  deliveries,
  destinationConnections,
  destinationRequests,
  mentions,
  oauthApplications,
  projects,
  routes,
} = schema;
const key = randomBytes(32).toString('base64');
const { config } = testConfig({}, { ...testEnv(), ENCRYPTION_KEY: key });
const issue = {
  id: 'issue-1',
  url: 'https://linear.app/northwind/issue/PAY-1/double-debit',
};
const replies = {
  emptyAttachments: { data: { attachmentsForURL: { nodes: [] } } },
  emptyRecovery: { data: { issues: { nodes: [] } } },
  created: { data: { issueCreate: { success: true, issue } } },
  attached: { data: { attachmentCreate: { success: true } } },
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

let testDb: TestDatabase;
let db: Db;
let projectId: string;
let appId: string;

function outputs(respond: (index: number) => Response | Promise<Response>): {
  client: OutputClient;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    client: {
      sendDigest: () => Promise.reject(new Error('unexpected digest')),
      createLinearIssue: createManualLinearIssue,
      sendSpikeAlert: () => Promise.reject(new Error('unexpected spike')),
      sendBrief: () => Promise.reject(new Error('unexpected brief')),
      sendBriefEmail: () => Promise.reject(new Error('unexpected brief')),
      refreshLinearGrant,
      connectedLinearTransport: (store, secret, access, options) =>
        connectedLinearTransport(store, secret, access, {
          ...options,
          fetch: (input, init) => {
            calls.push(typeof init?.body === 'string' ? init.body : '');
            return Promise.resolve(respond(calls.length - 1));
          },
        }),
    },
  };
}

function deps(client: OutputClient, store: Db = db): AlertsDeps {
  return {
    db: store,
    outputs: client,
    config,
    logger: createLogger({ name: 'test', level: 'silent' }),
    now: () => new Date(),
    signal: new AbortController().signal,
  };
}

async function scenario() {
  const route = await seedLinearRoute(db, key, {
    workspaceId: DEFAULT_WORKSPACE_ID,
    projectId,
    applicationId: appId,
    accessExpiresAt: new Date(Date.now() + 3_600_000),
  });
  const [mention] = await db
    .insert(mentions)
    .values({
      projectId,
      sourceType: 'x',
      externalId: randomUUID(),
      url: `https://x.com/i/web/status/${randomUUID()}`,
      text: 'charged twice',
      createdAt: new Date(),
      contentHash: randomUUID(),
      label: 'complaint',
      parentLabel: 'complaint',
      sentiment: 'negative',
      relevance: 90,
      classifiedAt: new Date(Date.now() + 3_600_000),
    })
    .returning({ id: mentions.id });
  if (mention === undefined) throw new Error('no mention');
  return { ...route, mentionId: mention.id };
}

async function alerts(client: OutputClient, mentionId: string, store: Db = db) {
  const batchId = randomUUID();
  await db
    .update(mentions)
    .set({ alertsBatchId: batchId })
    .where(
      and(inArray(mentions.id, [mentionId]), isNull(mentions.alertsSettledAt)),
    );
  return runAlerts(
    deps(client, store),
    batchId,
    { projectId, mentionIds: [mentionId] },
    {
      token: randomUUID(),
      final: true,
    },
  ).catch((error: unknown) => error);
}

const requestRows = () =>
  db
    .select()
    .from(destinationRequests)
    .orderBy(asc(destinationRequests.admittedAt));
const mentionRow = async (id: string) => {
  const [row] = await db.select().from(mentions).where(eq(mentions.id, id));
  return row;
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'payments app',
    })
    .returning({ id: projects.id });
  projectId = project?.id ?? '';
});

beforeEach(async () => {
  await db.delete(deliveries);
  await db.delete(destinationRequests);
  await db.delete(routes);
  await db.delete(destinationConnections);
  await db.delete(mentions);
  await db.delete(oauthApplications);
  appId = randomUUID();
  await db.insert(oauthApplications).values({
    id: appId,
    provider: 'linear',
    generation: 1,
    enabled: true,
    secrets: encryptBound(
      JSON.stringify({ clientId: 'invented', clientSecret: 'invented' }),
      key,
      oauthApplicationContext('linear', appId),
    ),
  });
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('connected Linear alerts', () => {
  it('creates the issue outside the route transaction and records delivery with the terminal request', async () => {
    const { routeId, mentionId } = await scenario();
    const { client, calls } = outputs((index) =>
      json(
        [
          replies.emptyAttachments,
          replies.emptyRecovery,
          replies.created,
          replies.attached,
        ][index],
      ),
    );
    expect(await alerts(client, mentionId)).toMatchObject({ sent: 1 });
    expect(calls).toHaveLength(4);
    expect(calls[0]).not.toContain('invented-access');
    const [delivery] = await db
      .select()
      .from(deliveries)
      .where(eq(deliveries.routeId, routeId));
    expect(delivery).toMatchObject({ status: 'sent', externalUrl: issue.url });
    const requests = await requestRows();
    expect(requests.map((row) => row.state)).toEqual([
      'finished',
      'finished',
      'finished',
      'finished',
    ]);
    expect(requests[3]?.result).toMatchObject({ accounting: 'recorded' });
    expect((await mentionRow(mentionId))?.alertsSettledAt).not.toBeNull();
  });

  it('retries a transient lookup failure and counts it on the final attempt', async () => {
    const { routeId, mentionId } = await scenario();
    const { client, calls } = outputs(() => json({}, 500));
    const outcome = await alerts(client, mentionId);
    expect(outcome).toBeInstanceOf(Error);
    expect(calls).toHaveLength(1);
    const [delivery] = await db
      .select()
      .from(deliveries)
      .where(eq(deliveries.routeId, routeId));
    expect(delivery?.status).toBe('retrying');
    expect((await requestRows())[0]).toMatchObject({
      state: 'finished',
      result: { receipt: { outcome: 'read-failed' }, accounting: 'none' },
    });
    expect((await mentionRow(mentionId))?.alertsFailures).toBe(1);
  });

  it('counts a definitive lookup rejection as a failed delivery, not a stop', async () => {
    const { routeId, mentionId } = await scenario();
    const { client } = outputs(() =>
      json(
        { errors: [{ message: 'no', extensions: { code: 'FORBIDDEN' } }] },
        403,
      ),
    );
    expect(await alerts(client, mentionId)).toMatchObject({
      failed: 1,
      stopped: false,
    });
    const [delivery] = await db
      .select()
      .from(deliveries)
      .where(eq(deliveries.routeId, routeId));
    expect(delivery?.status).toBe('failed');
    expect((await mentionRow(mentionId))?.alertsSettledAt).not.toBeNull();
  });

  it('pauses the destination for reconnect when Linear rejects the grant on a lookup', async () => {
    const { connectionId, routeId, mentionId } = await scenario();
    const { client, calls } = outputs(() =>
      json(
        {
          errors: [
            { message: 'no', extensions: { code: 'AUTHENTICATION_ERROR' } },
          ],
        },
        401,
      ),
    );
    expect(await alerts(client, mentionId)).toMatchObject({
      sent: 0,
      failed: 0,
    });
    expect(calls).toHaveLength(1);
    expect(
      await db.select().from(deliveries).where(eq(deliveries.routeId, routeId)),
    ).toEqual([]);
    const [connection] = await db
      .select()
      .from(destinationConnections)
      .where(eq(destinationConnections.id, connectionId));
    expect(connection?.state).toBe('needs-reconnect');
    const row = await mentionRow(mentionId);
    expect(row?.alertsSettledAt).toBeNull();
    expect(row?.alertsFailures ?? 0).toBe(0);
  });

  it('pauses the destination for reconnect on a GraphQL auth error in a 200 response', async () => {
    const { connectionId, routeId, mentionId } = await scenario();
    const { client } = outputs(() =>
      json({
        data: null,
        errors: [{ message: 'no', extensions: { code: 'UNAUTHENTICATED' } }],
      }),
    );
    expect(await alerts(client, mentionId)).toMatchObject({ failed: 0 });
    expect(
      await db.select().from(deliveries).where(eq(deliveries.routeId, routeId)),
    ).toEqual([]);
    const [connection] = await db
      .select()
      .from(destinationConnections)
      .where(eq(destinationConnections.id, connectionId));
    expect(connection?.state).toBe('needs-reconnect');
    expect((await mentionRow(mentionId))?.alertsSettledAt).toBeNull();
  });

  it('pauses the destination for reconnect when Linear rejects the grant on create', async () => {
    const { connectionId, routeId, mentionId } = await scenario();
    const { client } = outputs((index) =>
      index < 2
        ? json([replies.emptyAttachments, replies.emptyRecovery][index])
        : json({}, 401),
    );
    expect(await alerts(client, mentionId)).toMatchObject({ failed: 0 });
    expect(
      await db.select().from(deliveries).where(eq(deliveries.routeId, routeId)),
    ).toEqual([]);
    expect((await requestRows())[2]).toMatchObject({
      state: 'finished',
      result: { receipt: { outcome: 'rejected', status: 401 } },
    });
    const [connection] = await db
      .select()
      .from(destinationConnections)
      .where(eq(destinationConnections.id, connectionId));
    expect(connection?.state).toBe('needs-reconnect');
    expect((await mentionRow(mentionId))?.alertsSettledAt).toBeNull();
  });

  it.each([{ first: 'linear' }, { first: 'slack' }])(
    'keeps a peer route delivering in the same job when Linear rejects the grant ($first seeded first)',
    async ({ first }) => {
      const peer = () =>
        db.transaction((tx) =>
          addRoute(tx, key, {
            projectId,
            match: {},
            output: {
              kind: 'slack',
              webhookUrl: 'https://hooks.slack.com/services/fake',
            },
          }),
        );
      const slackFirst = first === 'slack' ? await peer() : null;
      const { connectionId, routeId, mentionId } = await scenario();
      const slackRouteId = slackFirst ?? (await peer());
      const { client } = outputs((index) =>
        index < 2
          ? json([replies.emptyAttachments, replies.emptyRecovery][index])
          : json({}, 401),
      );
      const digests: string[][] = [];
      const outcome = await alerts(
        {
          ...client,
          sendDigest: (output, digest) => {
            digests.push(digest.mentions.map(({ id }) => id));
            return Promise.resolve();
          },
        },
        mentionId,
      );
      expect(outcome).toMatchObject({ sent: 1, failed: 0 });
      expect(digests).toEqual([[mentionId]]);
      expect(
        await db
          .select({ routeId: deliveries.routeId, status: deliveries.status })
          .from(deliveries),
      ).toEqual([{ routeId: slackRouteId, status: 'sent' }]);
      const requests = await requestRows();
      expect(new Set(requests.map(({ routeId: id }) => id))).toEqual(
        new Set([routeId]),
      );
      expect(requests[2]).toMatchObject({
        state: 'finished',
        result: { receipt: { outcome: 'rejected', status: 401 } },
      });
      const [connection] = await db
        .select()
        .from(destinationConnections)
        .where(eq(destinationConnections.id, connectionId));
      expect(connection?.state).toBe('needs-reconnect');
      const row = await mentionRow(mentionId);
      expect(row?.alertsSettledAt).toBeNull();
      expect(row?.alertsFailures ?? 0).toBe(0);
    },
  );

  it('runs the whole alerts job on a single pooled connection', async () => {
    const { routeId, mentionId } = await scenario();
    const single = createSingleConnectionDb(testDb.url);
    try {
      const { client } = outputs((index) =>
        json(
          [
            replies.emptyAttachments,
            replies.emptyRecovery,
            replies.created,
            replies.attached,
          ][index],
        ),
      );
      expect(await alerts(client, mentionId, single)).toMatchObject({
        sent: 1,
      });
    } finally {
      await single.$client.end();
    }
    const [delivery] = await db
      .select()
      .from(deliveries)
      .where(eq(deliveries.routeId, routeId));
    expect(delivery?.status).toBe('sent');
    expect((await requestRows()).at(-1)?.result).toMatchObject({
      accounting: 'recorded',
    });
  });

  it('keeps the receipt but writes no delivery when the route is gone before accounting', async () => {
    const { routeId, mentionId } = await scenario();
    const { client } = outputs(async (index) => {
      if (index === 3) await db.delete(routes).where(eq(routes.id, routeId));
      return json(
        [
          replies.emptyAttachments,
          replies.emptyRecovery,
          replies.created,
          replies.attached,
        ][index],
      );
    });
    const outcome = await alerts(client, mentionId);
    expect(outcome).not.toMatchObject({ sent: 1 });
    expect(await db.select().from(deliveries)).toEqual([]);
    expect((await requestRows())[3]).toMatchObject({
      state: 'finished',
      result: {
        receipt: { operation: 'attachment-create', outcome: 'ok' },
        accounting: 'fenced',
      },
    });
  });

  it('serializes failure accounting after a finished read failure with a concurrent removal', async () => {
    const { routeId, connectionId, mentionId } = await scenario();
    let armed = false;
    let transactions = 0;
    let release: () => void = () => undefined;
    const released = new Promise<void>((done) => {
      release = done;
    });
    const waiting = async () => {
      const [row] = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`,
      );
      return row?.waiting ?? 0;
    };
    const watched = new Proxy(db, {
      get(target, property, receiver): unknown {
        if (property !== 'transaction') {
          const value: unknown = Reflect.get(target, property, receiver);
          return value;
        }
        return async (...args: Parameters<typeof db.transaction>) => {
          if (armed) transactions += 1;
          if (armed && transactions === 2) {
            let held = false;
            const started: Promise<unknown>[] = [];
            const removal = target.transaction(async (tx) => {
              await tx.execute(
                sql`select pg_advisory_xact_lock(hashtextextended(${`destination-connection:${connectionId}`}, 0))`,
              );
              held = true;
              await released;
              await tx.delete(routes).where(eq(routes.id, routeId));
            });
            started.push(removal);
            let fallback: ReturnType<typeof target.transaction> | null = null;
            try {
              await expect.poll(() => held).toBe(true);
              fallback = target.transaction(...args);
              started.push(fallback);
              await expect.poll(waiting).toBe(1);
            } finally {
              release();
              await Promise.allSettled(started);
            }
            await removal;
            return fallback;
          }
          return target.transaction(...args);
        };
      },
    });
    const { client } = outputs(() => {
      armed = true;
      return json({}, 500);
    });
    const outcome = await alerts(client, mentionId, watched);
    expect(outcome).toMatchObject({ stopped: true });
    expect(await db.select().from(deliveries)).toEqual([]);
    expect((await requestRows())[0]).toMatchObject({
      state: 'finished',
      result: { receipt: { outcome: 'read-failed' } },
    });
    expect((await mentionRow(mentionId))?.alertsHeldAt ?? null).toBeNull();
  });

  it('records a terminal rejection as a failed delivery with its request', async () => {
    const { routeId, mentionId } = await scenario();
    const { client } = outputs((index) =>
      index < 2
        ? json([replies.emptyAttachments, replies.emptyRecovery][index])
        : json(
            { errors: [{ message: 'no', extensions: { code: 'FORBIDDEN' } }] },
            403,
          ),
    );
    expect(await alerts(client, mentionId)).toMatchObject({ failed: 1 });
    const [delivery] = await db
      .select()
      .from(deliveries)
      .where(eq(deliveries.routeId, routeId));
    expect(delivery?.status).toBe('failed');
    expect((await requestRows())[2]?.result).toMatchObject({
      receipt: { outcome: 'rejected', status: 403 },
      accounting: 'recorded',
    });
  });

  it('keeps an uncertain create blocking, counts no failure and sends nothing on the next run', async () => {
    const { routeId, mentionId } = await scenario();
    const first = outputs((index) =>
      index < 2
        ? json([replies.emptyAttachments, replies.emptyRecovery][index])
        : json({}, 503),
    );
    expect(await alerts(first.client, mentionId)).toMatchObject({
      sent: 0,
      failed: 0,
    });
    expect(first.calls).toHaveLength(3);
    expect((await requestRows())[2]).toMatchObject({ state: 'uncertain' });
    expect(
      await db.select().from(deliveries).where(eq(deliveries.routeId, routeId)),
    ).toEqual([]);
    const pending = await mentionRow(mentionId);
    expect(pending?.alertsSettledAt).toBeNull();
    expect(pending?.alertsFailures ?? 0).toBe(0);
    const second = outputs(() => json(replies.emptyAttachments));
    await alerts(second.client, mentionId);
    expect(second.calls).toEqual([]);
    expect((await mentionRow(mentionId))?.alertsSettledAt).toBeNull();
  });

  it('sends nothing once admission is closed, and counts no attempt', async () => {
    const { connectionId, mentionId } = await scenario();
    await db
      .update(destinationConnections)
      .set({ admissionClosedAt: new Date(), admissionClosedRevision: 1 })
      .where(eq(destinationConnections.id, connectionId));
    const { client, calls } = outputs(() => json(replies.emptyAttachments));
    expect(await alerts(client, mentionId)).toMatchObject({
      sent: 0,
      failed: 0,
    });
    expect(calls).toEqual([]);
    expect(await requestRows()).toEqual([]);
    const row = await mentionRow(mentionId);
    expect(row?.alertsSettledAt).toBeNull();
    expect(row?.alertsFailures ?? 0).toBe(0);
  });

  it('keeps the receipt but never counts success when batch ownership is lost before accounting', async () => {
    const { routeId, mentionId } = await scenario();
    const { client } = outputs(async (index) => {
      if (index === 3)
        await db.update(batchExecutions).set({ token: randomUUID() });
      return json(
        [
          replies.emptyAttachments,
          replies.emptyRecovery,
          replies.created,
          replies.attached,
        ][index],
      );
    });
    const outcome = await alerts(client, mentionId);
    expect(outcome).not.toMatchObject({ sent: 1 });
    expect(
      await db.select().from(deliveries).where(eq(deliveries.routeId, routeId)),
    ).toEqual([]);
    expect((await requestRows())[3]).toMatchObject({
      state: 'finished',
      result: {
        receipt: { operation: 'attachment-create', outcome: 'ok' },
        accounting: 'fenced',
      },
    });
  });
});
