import { randomBytes, randomUUID } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { decryptBound } from '../src/crypto/decryptBound.ts';
import { destinationDetailsContext } from '../src/crypto/destinationDetailsContext.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { oauthApplicationContext } from '../src/crypto/oauthApplicationContext.ts';
import { providerCleanupContext } from '../src/crypto/providerCleanupContext.ts';
import { routeContext } from '../src/crypto/routeContext.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  deliveries,
  destinationConnections,
  destinationRemovalEvidence,
  destinationRequests,
  mentions,
  oauthApplications,
  projects,
  providerCleanup,
  routes,
  securityEvents,
  users,
} from '../src/db/schema.ts';
import { admitLinearRequest } from '../src/oauth/admitLinearRequest.ts';
import { finishLinearRequest } from '../src/oauth/finishLinearRequest.ts';
import { pruneRemovalEvidence } from '../src/oauth/pruneRemovalEvidence.ts';
import { removeDestination } from '../src/oauth/removeDestination.ts';
import { currentRoute } from '../src/routes/currentRoute.ts';
import { createSingleConnectionDb } from '../src/testing/createSingleConnectionDb.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { seedLinearRoute } from '../src/testing/seedLinearRoute.ts';
import type { ConnectionDetails, OAuthProvider } from '../src/types.ts';

const AT = new Date('2026-10-20T10:00:00Z');
const KEY = randomBytes(32).toString('base64');

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let actorId: string;
let projectId: string;
const apps: Record<OAuthProvider, string> = {
  slack: '',
  discord: '',
  linear: '',
};

async function connected(details: ConnectionDetails, webhookUrl: string) {
  const connectionId = randomUUID();
  await db.insert(destinationConnections).values({
    id: connectionId,
    projectId,
    provider: details.provider,
    applicationId: apps[details.provider],
    details: encryptBound(
      JSON.stringify(details),
      KEY,
      destinationDetailsContext(
        DEFAULT_WORKSPACE_ID,
        projectId,
        details.provider,
        connectionId,
      ),
    ),
  });
  const routeId = randomUUID();
  await db.insert(routes).values({
    id: routeId,
    projectId,
    match: {},
    outputType: details.provider,
    outputConfig: encryptBound(
      JSON.stringify({ kind: details.provider, webhookUrl }),
      KEY,
      routeContext(DEFAULT_WORKSPACE_ID, routeId),
    ),
    connectionId,
  });
  return { routeId, connectionId };
}

const remove = (routeId: string, key: string | null = KEY, authorized = true) =>
  db.transaction((tx) =>
    removeDestination(tx, key ?? undefined, {
      routeId,
      projectId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      actorId,
      now: AT,
      authorizeConnected: () => Promise.resolve(authorized),
    }),
  );

async function evidenceOf(connectionId: string) {
  const [row] = await db
    .select()
    .from(destinationRemovalEvidence)
    .where(eq(destinationRemovalEvidence.connectionId, connectionId));
  return row;
}

async function cleanup(connectionId: string) {
  const [row] = await db
    .select()
    .from(providerCleanup)
    .where(eq(providerCleanup.sourceId, connectionId));
  return row;
}

function payloadOf(row: typeof providerCleanup.$inferSelect) {
  if (row.payload === null) return null;
  return JSON.parse(
    decryptBound(
      row.payload,
      KEY,
      providerCleanupContext(row.provider, row.applicationId, row.id),
    ),
  ) as unknown;
}

const discordDetails: ConnectionDetails = {
  provider: 'discord',
  guildId: '66',
  channelId: '55',
  webhookId: '1234',
  name: 'Openlisten',
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  const [user] = await db
    .insert(users)
    .values({
      email: 'owner@example.test',
      passwordHash: 'unused',
      superAdmin: true,
      passwordChangedAt: AT,
    })
    .returning({ id: users.id });
  actorId = user?.id ?? '';
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Zuripay',
    })
    .returning({ id: projects.id });
  projectId = project?.id ?? '';
  for (const provider of ['slack', 'discord'] as const) {
    const [app] = await db
      .insert(oauthApplications)
      .values({ provider, generation: 1, enabled: true, secrets: 'sealed' })
      .returning({ id: oauthApplications.id });
    apps[provider] = app?.id ?? '';
  }
  const linearApp = randomUUID();
  await db.insert(oauthApplications).values({
    id: linearApp,
    provider: 'linear',
    generation: 1,
    enabled: true,
    secrets: encryptBound(
      JSON.stringify({ clientId: 'invented', clientSecret: 'invented' }),
      KEY,
      oauthApplicationContext('linear', linearApp),
    ),
  });
  apps.linear = linearApp;
});

beforeEach(async () => {
  await db.delete(destinationRemovalEvidence);
  await db.delete(destinationRequests);
  await db.delete(securityEvents);
  await db.delete(providerCleanup);
  await db.delete(routes);
  await db.delete(destinationConnections);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('removeDestination', () => {
  it('deletes a manual destination as before, with no cleanup', async () => {
    const id = randomUUID();
    await db.insert(routes).values({
      id,
      projectId,
      match: {},
      outputType: 'slack',
      outputConfig: 'x',
    });
    expect(await remove(id)).toBe('removed');
    expect(await db.select().from(routes)).toEqual([]);
    expect(await db.select().from(providerCleanup)).toEqual([]);
  });

  it('disconnects a Discord destination and queues deletion of its own webhook', async () => {
    const { routeId, connectionId } = await connected(
      discordDetails,
      'https://discord.com/api/webhooks/1234/invented-token',
    );
    expect(await remove(routeId)).toBe('removed');
    expect(await db.select().from(routes)).toEqual([]);
    const [connection] = await db.select().from(destinationConnections);
    expect(connection).toMatchObject({
      state: 'disconnected',
      disconnectedAt: AT,
      revision: 2,
    });
    const row = await cleanup(connectionId);
    if (row === undefined) throw new Error('no cleanup');
    expect(row).toMatchObject({
      sourceKind: 'connection',
      sourceGeneration: 1,
      operation: 'discord-webhook-delete',
      state: 'pending',
      target: 'Server ID 66 · Channel ID 55',
    });
    expect(payloadOf(row)).toEqual({
      operation: 'discord-webhook-delete',
      webhookId: '1234',
      webhookToken: 'invented-token',
    });
    expect(
      await db
        .select({ operation: securityEvents.operation })
        .from(securityEvents),
    ).toEqual([{ operation: 'destination.disconnect' }]);
  });

  it('records manual cleanup with the Slack configuration link', async () => {
    const { routeId, connectionId } = await connected(
      {
        provider: 'slack',
        teamId: 'T1',
        teamName: 'Northwind HQ',
        channelId: 'C1',
        channelName: '#zuripay-alerts',
        configurationUrl: 'https://northwind.slack.com/services/B1',
      },
      'https://hooks.slack.com/services/T1/B1/invented',
    );
    expect(await remove(routeId)).toBe('manual-slack');
    const row = await cleanup(connectionId);
    if (row === undefined) throw new Error('no cleanup');
    expect(row).toMatchObject({ state: 'manual', reason: 'manual-required' });
    expect(payloadOf(row)).toEqual({
      operation: 'slack-manual',
      configurationUrl: 'https://northwind.slack.com/services/B1',
    });
  });

  it('never queues deletion of a webhook it cannot prove it owns', async () => {
    const { routeId, connectionId } = await connected(
      discordDetails,
      'https://discord.com/api/webhooks/9999/someone-else',
    );
    expect(await remove(routeId)).toBe('manual');
    expect(await cleanup(connectionId)).toMatchObject({
      state: 'manual',
      reason: 'manual-required',
      payload: null,
    });
  });

  it.each(['slack', 'discord'] as const)(
    'removes a %s destination locally while the key is missing and keeps its sealed webhook as evidence',
    async (provider) => {
      const { routeId, connectionId } = await connected(
        provider === 'discord'
          ? discordDetails
          : {
              provider: 'slack',
              teamId: 'T1',
              teamName: 'Northwind HQ',
              channelId: 'C1',
              channelName: '#zuripay-alerts',
              configurationUrl: null,
            },
        provider === 'discord'
          ? 'https://discord.com/api/webhooks/1234/invented-token'
          : 'https://hooks.slack.com/services/T1/B1/invented',
      );
      const [before] = await db
        .select()
        .from(routes)
        .where(eq(routes.id, routeId));
      expect(await remove(routeId, null)).toBe('manual-unreadable');
      expect(await db.select().from(routes)).toEqual([]);
      expect(await evidenceOf(connectionId)).toMatchObject({
        routeId,
        provider,
        reason: 'no-key',
        routeOutput: before?.outputConfig,
        credentials: null,
        disposedAt: null,
      });
      const [connection] = await db.select().from(destinationConnections);
      expect(connection).toMatchObject({
        state: 'disconnected',
        credentials: null,
      });
      expect(await cleanup(connectionId)).toMatchObject({
        state: 'manual',
        payload: null,
        target: null,
      });
      expect(
        await db
          .select({ operation: securityEvents.operation })
          .from(securityEvents),
      ).toEqual([{ operation: 'destination.removed-unreadable' }]);
    },
  );

  it('keeps an unreadable webhook openable only with its original key and route context', async () => {
    const { routeId, connectionId } = await connected(
      discordDetails,
      'https://discord.com/api/webhooks/1234/invented-token',
    );
    const originalKey = randomBytes(32).toString('base64');
    const original = encryptBound(
      JSON.stringify({
        kind: 'discord',
        webhookUrl: 'https://discord.com/api/webhooks/1234/invented-token',
      }),
      originalKey,
      routeContext(DEFAULT_WORKSPACE_ID, routeId),
    );
    await db
      .update(routes)
      .set({ outputConfig: original })
      .where(eq(routes.id, routeId));
    expect(await remove(routeId)).toBe('manual-unreadable');
    const evidence = await evidenceOf(connectionId);
    expect(evidence).toMatchObject({ reason: 'unreadable' });
    expect(evidence?.routeOutput).toBe(original);
    expect(
      decryptBound(
        evidence?.routeOutput ?? '',
        originalKey,
        routeContext(DEFAULT_WORKSPACE_ID, evidence?.routeId ?? ''),
      ),
    ).toContain('invented-token');
    expect(() =>
      decryptBound(
        evidence?.routeOutput ?? '',
        originalKey,
        routeContext(DEFAULT_WORKSPACE_ID, randomUUID()),
      ),
    ).toThrow();
    expect(await cleanup(connectionId)).toMatchObject({
      state: 'manual',
      payload: null,
    });
  });

  it('writes nothing for an unreadable destination when live authority is gone', async () => {
    const { routeId, connectionId } = await connected(
      discordDetails,
      'https://discord.com/api/webhooks/1234/invented-token',
    );
    expect(await remove(routeId, null, false)).toBe('refused');
    expect(await db.select().from(routes)).toHaveLength(1);
    expect(await evidenceOf(connectionId)).toBeUndefined();
    expect(await cleanup(connectionId)).toBeUndefined();
  });

  it('rolls back an unreadable removal and its evidence when the audit write fails', async () => {
    const { routeId, connectionId } = await connected(
      discordDetails,
      'https://discord.com/api/webhooks/1234/invented-token',
    );
    await db.execute(
      sql.raw(
        "create function reject_unreadable_event() returns trigger language plpgsql as $$ begin raise exception 'invented-removal-failure'; end $$",
      ),
    );
    await db.execute(
      sql`create trigger reject_unreadable_event before insert on security_events for each row execute function reject_unreadable_event()`,
    );
    try {
      await expect(remove(routeId, null)).rejects.toThrow();
      expect(await db.select().from(routes)).toHaveLength(1);
      expect(await evidenceOf(connectionId)).toBeUndefined();
      expect(await cleanup(connectionId)).toBeUndefined();
      const [connection] = await db.select().from(destinationConnections);
      expect(connection?.state).toBe('active');
    } finally {
      await db.execute(
        sql`drop trigger reject_unreadable_event on security_events`,
      );
      await db.execute(sql`drop function reject_unreadable_event()`);
    }
  });

  it('disposes only removal evidence that is due, keeping its identifiers', async () => {
    const due = await connected(
      discordDetails,
      'https://discord.com/api/webhooks/1234/invented-token',
    );
    const later = await connected(
      discordDetails,
      'https://discord.com/api/webhooks/1234/invented-token',
    );
    expect(await remove(due.routeId, null)).toBe('manual-unreadable');
    expect(await remove(later.routeId, null)).toBe('manual-unreadable');
    await db
      .update(destinationRemovalEvidence)
      .set({ disposeAfter: new Date(Date.now() - 1000) })
      .where(eq(destinationRemovalEvidence.connectionId, due.connectionId));
    await db
      .update(destinationRemovalEvidence)
      .set({ disposeAfter: new Date(Date.now() + 3_600_000) })
      .where(eq(destinationRemovalEvidence.connectionId, later.connectionId));
    expect(await pruneRemovalEvidence(db)).toBe(1);
    const disposed = await evidenceOf(due.connectionId);
    expect(disposed).toMatchObject({
      routeId: due.routeId,
      routeOutput: null,
    });
    expect(disposed?.disposedAt).not.toBeNull();
    expect((await evidenceOf(later.connectionId))?.routeOutput).not.toBeNull();
    expect(
      await db
        .select({ operation: securityEvents.operation })
        .from(securityEvents)
        .where(
          eq(securityEvents.operation, 'destination.removal-evidence-disposed'),
        ),
    ).toHaveLength(1);
  });

  it('rolls everything back when a later write fails', async () => {
    const { routeId } = await connected(
      discordDetails,
      'https://discord.com/api/webhooks/1234/invented-token',
    );
    await db.execute(
      sql.raw(
        "create function reject_disconnect_event() returns trigger language plpgsql as $$ begin raise exception 'invented-removal-failure'; end $$",
      ),
    );
    await db.execute(
      sql`create trigger reject_disconnect_event before insert on security_events for each row execute function reject_disconnect_event()`,
    );
    try {
      await expect(remove(routeId)).rejects.toThrow();
      expect(await db.select().from(routes)).toHaveLength(1);
      expect(await db.select().from(providerCleanup)).toEqual([]);
      const [connection] = await db.select().from(destinationConnections);
      expect(connection?.state).toBe('active');
    } finally {
      await db.execute(
        sql`drop trigger reject_disconnect_event on security_events`,
      );
      await db.execute(sql`drop function reject_disconnect_event()`);
    }
  });

  it('reports a destination that is not in the project', async () => {
    expect(await remove(randomUUID())).toBe('missing');
  });
});

describe('currentRoute', () => {
  const status = async (routeId: string) => {
    const [route] = await db
      .select()
      .from(routes)
      .where(eq(routes.id, routeId));
    if (route === undefined) throw new Error('no route');
    return (await db.transaction((tx) => currentRoute(tx, route))).status;
  };

  it('reads an active destination as current, even after its name changes', async () => {
    const { routeId } = await connected(
      discordDetails,
      'https://discord.com/api/webhooks/1234/invented-token',
    );
    const [snapshot] = await db
      .select()
      .from(routes)
      .where(eq(routes.id, routeId));
    await db
      .update(routes)
      .set({ name: 'Renamed', outputConfig: 'reencrypted' })
      .where(eq(routes.id, routeId));
    if (snapshot === undefined) throw new Error('no route');
    const fresh = await db.transaction((tx) => currentRoute(tx, snapshot));
    expect(fresh).toMatchObject({
      status: 'current',
      route: { name: 'Renamed' },
    });
  });

  it('reads a paused connection or a turned-off app as paused', async () => {
    const { routeId, connectionId } = await connected(
      discordDetails,
      'https://discord.com/api/webhooks/1234/invented-token',
    );
    await db
      .update(destinationConnections)
      .set({ state: 'needs-reconnect' })
      .where(eq(destinationConnections.id, connectionId));
    expect(await status(routeId)).toBe('paused');
    await db
      .update(destinationConnections)
      .set({ state: 'active' })
      .where(eq(destinationConnections.id, connectionId));
    await db
      .update(oauthApplications)
      .set({ enabled: false })
      .where(eq(oauthApplications.id, apps.discord));
    expect(await status(routeId)).toBe('paused');
    await db
      .update(oauthApplications)
      .set({ enabled: true })
      .where(eq(oauthApplications.id, apps.discord));
  });

  it('reads a removed destination as gone', async () => {
    const { routeId } = await connected(
      discordDetails,
      'https://discord.com/api/webhooks/1234/invented-token',
    );
    const [route] = await db
      .select()
      .from(routes)
      .where(eq(routes.id, routeId));
    await remove(routeId);
    if (route === undefined) throw new Error('no route');
    expect((await db.transaction((tx) => currentRoute(tx, route))).status).toBe(
      'gone',
    );
  });
});

describe('disconnecting a connected Linear destination', () => {
  const linearRoute = () =>
    seedLinearRoute(db, KEY, {
      workspaceId: DEFAULT_WORKSPACE_ID,
      projectId,
      applicationId: apps.linear,
      accessExpiresAt: new Date(Date.now() + 3_600_000),
    });
  const request = (
    seeded: { routeId: string; connectionId: string },
    state: 'running' | 'uncertain' | 'finished',
    deadlineAt: Date,
  ) =>
    db.insert(destinationRequests).values({
      owner: randomUUID(),
      connectionId: seeded.connectionId,
      projectId,
      routeId: seeded.routeId,
      generation: 1,
      connectionRevision: 1,
      applicationId: apps.linear,
      operation: 'issue-create',
      issueId: randomUUID(),
      state,
      admittedAt: new Date(deadlineAt.getTime() - 15_000),
      deadlineAt,
      finishedAt: state === 'finished' ? new Date() : null,
      result:
        state === 'running'
          ? null
          : {
              receipt: {
                version: 1,
                operation: 'issue-create',
                outcome: state === 'uncertain' ? 'unknown' : 'unsent',
              },
              accounting: 'none',
            },
    });
  const connectionOf = async (id: string) => {
    const [row] = await db
      .select()
      .from(destinationConnections)
      .where(eq(destinationConnections.id, id));
    if (row === undefined) throw new Error('no connection');
    return row;
  };

  it('removes a drained destination locally, keeps request evidence and records manual Linear cleanup', async () => {
    const seeded = await linearRoute();
    await request(seeded, 'finished', new Date(Date.now() - 1000));
    expect(await remove(seeded.routeId)).toBe('manual-linear');
    expect(
      await db.select().from(routes).where(eq(routes.id, seeded.routeId)),
    ).toEqual([]);
    expect(await connectionOf(seeded.connectionId)).toMatchObject({
      state: 'disconnected',
      credentials: null,
      previousCredentials: null,
    });
    expect(await db.select().from(destinationRequests)).toHaveLength(1);
    const record = await cleanup(seeded.connectionId);
    expect(record).toMatchObject({
      provider: 'linear',
      payload: null,
      target: 'Northwind · Payments',
    });
  });

  it('removes a drained Linear destination without the key and keeps both sign-in ciphertexts as evidence', async () => {
    const seeded = await linearRoute();
    const before = await connectionOf(seeded.connectionId);
    expect(await remove(seeded.routeId, null)).toBe('manual-unreadable');
    expect(await evidenceOf(seeded.connectionId)).toMatchObject({
      provider: 'linear',
      reason: 'no-key',
      generation: before.generation,
      credentials: before.credentials,
      accessExpiresAt: before.accessExpiresAt,
      previousCredentials: before.previousCredentials,
    });
    expect(await connectionOf(seeded.connectionId)).toMatchObject({
      state: 'disconnected',
      credentials: null,
      previousCredentials: null,
    });
    expect(await cleanup(seeded.connectionId)).toMatchObject({
      provider: 'linear',
      state: 'manual',
      target: null,
    });
  });

  it('keeps a Linear destination output sealed under another key as evidence, even with readable details', async () => {
    const seeded = await linearRoute();
    const [route] = await db
      .select()
      .from(routes)
      .where(eq(routes.id, seeded.routeId));
    const context = routeContext(DEFAULT_WORKSPACE_ID, seeded.routeId);
    const originalKey = randomBytes(32).toString('base64');
    const original = encryptBound(
      decryptBound(route?.outputConfig ?? '', KEY, context),
      originalKey,
      context,
    );
    await db
      .update(routes)
      .set({ outputConfig: original })
      .where(eq(routes.id, seeded.routeId));
    expect(await remove(seeded.routeId)).toBe('manual-unreadable');
    const evidence = await evidenceOf(seeded.connectionId);
    expect(evidence).toMatchObject({ reason: 'unreadable' });
    expect(evidence?.routeOutput).toBe(original);
    expect(
      decryptBound(evidence?.routeOutput ?? '', originalKey, context),
    ).toContain(seeded.connectionId);
  });

  it('still reports busy without the key while a request is running', async () => {
    const seeded = await linearRoute();
    await request(seeded, 'running', new Date(Date.now() + 60_000));
    expect(await remove(seeded.routeId, null)).toBe('busy');
    expect(await evidenceOf(seeded.connectionId)).toBeUndefined();
    expect(
      await db.select().from(routes).where(eq(routes.id, seeded.routeId)),
    ).toHaveLength(1);
  });

  it('pauses new sends and reports busy while a request is running, without removing anything', async () => {
    const seeded = await linearRoute();
    await request(seeded, 'running', new Date(Date.now() + 60_000));
    expect(await remove(seeded.routeId)).toBe('busy');
    const closed = await connectionOf(seeded.connectionId);
    expect(closed).toMatchObject({ state: 'active', revision: 2 });
    expect(closed.admissionClosedAt).not.toBeNull();
    expect(closed.credentials).not.toBeNull();
    expect(await remove(seeded.routeId)).toBe('busy');
    expect((await connectionOf(seeded.connectionId)).revision).toBe(2);
    expect(
      await db.select().from(routes).where(eq(routes.id, seeded.routeId)),
    ).toHaveLength(1);
    expect(await cleanup(seeded.connectionId)).toBeUndefined();
  });

  it('never treats an elapsed deadline, an uncertain create or an unresolved refresh as drained', async () => {
    const elapsed = await linearRoute();
    await request(elapsed, 'running', new Date(Date.now() - 1000));
    expect(await remove(elapsed.routeId)).toBe('needs-resolution');
    const uncertain = await linearRoute();
    await request(uncertain, 'uncertain', new Date(Date.now() - 1000));
    expect(await remove(uncertain.routeId)).toBe('needs-resolution');
    const refreshing = await linearRoute();
    await db
      .update(destinationConnections)
      .set({
        refreshState: 'uncertain',
        refreshToken: randomUUID(),
        refreshStartedAt: new Date(),
        refreshClaimRevision: 1,
      })
      .where(eq(destinationConnections.id, refreshing.connectionId));
    expect(await remove(refreshing.routeId)).toBe('needs-resolution');
    for (const seeded of [elapsed, uncertain, refreshing]) {
      const row = await connectionOf(seeded.connectionId);
      expect(row.state).toBe('active');
      expect(row.credentials).not.toBeNull();
      expect(row.admissionClosedAt).not.toBeNull();
    }
    expect(
      (await connectionOf(refreshing.connectionId)).refreshToken,
    ).not.toBeNull();
    expect(await db.select().from(providerCleanup)).toEqual([]);
  });

  it('lets a held request finish after closure, refuses new ones, then disconnects, all on one pooled connection', async () => {
    const single = createSingleConnectionDb(testDb.url);
    try {
      const seeded = await linearRoute();
      const binding = {
        routeId: seeded.routeId,
        projectId,
        workspaceId: DEFAULT_WORKSPACE_ID,
        teamId: 'team-1',
        connectionId: seeded.connectionId,
        applicationId: apps.linear,
        generation: 1,
        revision: 1,
        applicationRevision: 1,
      };
      const admit = (revision: number) =>
        admitLinearRequest(single, KEY, {
          binding: { ...binding, revision },
          authorization: 'Bearer invented-access',
          expiresAt: new Date(Date.now() + 3_600_000),
          operation: 'attachment-create',
          issueId: randomUUID(),
          timeoutMs: 10_000,
          authorize: () => Promise.resolve(true),
        });
      const held = await admit(1);
      if (held.status !== 'admitted') throw new Error(held.reason);
      const disconnect = () =>
        single.transaction((tx) =>
          removeDestination(tx, KEY, {
            routeId: seeded.routeId,
            projectId,
            workspaceId: DEFAULT_WORKSPACE_ID,
            actorId,
            now: new Date(),
            authorizeConnected: () => Promise.resolve(true),
          }),
        );
      expect(await disconnect()).toBe('busy');
      expect(await admit(2)).toEqual({
        status: 'withdrawn',
        reason: 'admission-closed',
      });
      expect(
        await finishLinearRequest(
          single,
          held.permit,
          { version: 1, operation: 'attachment-create', outcome: 'ok' },
          () => Promise.resolve('recorded'),
        ),
      ).toBe('finished');
      expect(await disconnect()).toBe('manual-linear');
    } finally {
      await single.$client.end();
    }
  });

  const waitingLocks = async () => {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`,
    );
    return row?.waiting ?? 0;
  };
  const disconnectWith = (
    routeId: string,
    authorizeConnected: () => Promise<boolean>,
  ) =>
    db.transaction((tx) =>
      removeDestination(tx, KEY, {
        routeId,
        projectId,
        workspaceId: DEFAULT_WORKSPACE_ID,
        actorId,
        now: new Date(),
        authorizeConnected,
      }),
    );

  it('waits for a finishing request’s accounting without deadlocking, then disconnects', async () => {
    const seeded = await linearRoute();
    const [mention] = await db
      .insert(mentions)
      .values({
        projectId,
        sourceType: 'x',
        externalId: randomUUID(),
        url: 'https://x.com/i/web/status/1',
        text: 'charged twice',
        createdAt: new Date(),
        contentHash: randomUUID(),
      })
      .returning({ id: mentions.id });
    const admitted = await admitLinearRequest(db, KEY, {
      binding: {
        routeId: seeded.routeId,
        projectId,
        workspaceId: DEFAULT_WORKSPACE_ID,
        teamId: 'team-1',
        connectionId: seeded.connectionId,
        applicationId: apps.linear,
        generation: 1,
        revision: 1,
        applicationRevision: 1,
      },
      authorization: 'Bearer invented-access',
      expiresAt: new Date(Date.now() + 3_600_000),
      operation: 'attachment-create',
      issueId: randomUUID(),
      timeoutMs: 10_000,
      authorize: () => Promise.resolve(true),
    });
    if (admitted.status !== 'admitted') throw new Error(admitted.reason);
    let release: () => void = () => undefined;
    let accounting = false;
    const finishing = finishLinearRequest(
      db,
      admitted.permit,
      { version: 1, operation: 'attachment-create', outcome: 'ok' },
      async (tx) => {
        accounting = true;
        await new Promise<void>((done) => {
          release = done;
        });
        await tx.insert(deliveries).values({
          routeId: seeded.routeId,
          mentionId: mention?.id ?? '',
          status: 'sent',
          updatedAt: new Date(),
        });
        return 'recorded';
      },
    );
    await expect.poll(() => accounting).toBe(true);
    const disconnecting = disconnectWith(seeded.routeId, () =>
      Promise.resolve(true),
    );
    await expect.poll(waitingLocks).toBe(1);
    release();
    expect(await finishing).toBe('finished');
    expect(await disconnecting).toBe('manual-linear');
    const [receipt] = await db.select().from(destinationRequests);
    expect(receipt).toMatchObject({
      state: 'finished',
      result: { accounting: 'recorded' },
    });
  });

  it('checks authority after the lock wait, so a revocation during the wait writes nothing', async () => {
    const seeded = await linearRoute();
    let allowed = true;
    let release: () => void = () => undefined;
    let held = false;
    const holder = db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`destination-connection:${seeded.connectionId}`}, 0))`,
      );
      held = true;
      await new Promise<void>((done) => {
        release = done;
      });
    });
    await expect.poll(() => held).toBe(true);
    const disconnecting = disconnectWith(seeded.routeId, () =>
      Promise.resolve(allowed),
    );
    await expect.poll(waitingLocks).toBe(1);
    allowed = false;
    release();
    await holder;
    expect(await disconnecting).toBe('refused');
    expect(await connectionOf(seeded.connectionId)).toMatchObject({
      state: 'active',
      admissionClosedAt: null,
      revision: 1,
    });
    expect(
      await db.select().from(routes).where(eq(routes.id, seeded.routeId)),
    ).toHaveLength(1);
    expect(await cleanup(seeded.connectionId)).toBeUndefined();
  });
});
