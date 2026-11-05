import { randomBytes, randomUUID } from 'node:crypto';

import {
  createDb,
  createLogger,
  lockRoute,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase, seedLinearRoute } from '@openlisten/core/testing';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PRUNE_HISTORY_ROWS } from '../src/constants.ts';
import { purgeDeletedWorkspaces } from '../src/retention/purgeDeletedWorkspaces.ts';

const {
  briefs,
  destinationConnections,
  destinationRequests,
  mentions,
  oauthApplications,
  projects,
  providerCleanup,
  routes,
  workspaces,
} = schema;
const KEY = randomBytes(32).toString('base64');
const NOW = new Date('2026-11-04T09:00:00Z');
const LATER = new Date('2026-11-05T09:00:00Z');
const silent = createLogger({ name: 'test', level: 'silent' });
let testDb: TestDatabase;
let db: Db;
let linearApp: string;
let discordApp: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  const apps = await db
    .insert(oauthApplications)
    .values([
      { provider: 'linear', generation: 1, enabled: true, secrets: 'sealed' },
      { provider: 'discord', generation: 1, enabled: true, secrets: 'sealed' },
    ])
    .returning({
      id: oauthApplications.id,
      provider: oauthApplications.provider,
    });
  linearApp = apps.find((app) => app.provider === 'linear')?.id ?? '';
  discordApp = apps.find((app) => app.provider === 'discord')?.id ?? '';
});

beforeEach(async () => {
  await db.delete(destinationRequests);
  await db.delete(routes);
  await db.delete(destinationConnections);
  await db.delete(providerCleanup);
  await db.delete(workspaces);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

async function workspace(status: 'active' | 'deleting', mentionCount = 1) {
  const [row] = await db
    .insert(workspaces)
    .values({
      name: `W ${randomUUID()}`,
      status,
      deletedAt: status === 'deleting' ? NOW : null,
    })
    .returning({ id: workspaces.id });
  if (row === undefined) throw new Error('No workspace');
  const [project] = await db
    .insert(projects)
    .values({ workspaceId: row.id, name: 'P', description: 'd' })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('No project');
  await db.insert(mentions).values(
    Array.from({ length: mentionCount }, () => {
      const externalId = randomUUID();
      return {
        projectId: project.id,
        sourceType: 'hn',
        externalId,
        url: `https://example.test/${externalId}`,
        text: 'invented post',
        createdAt: NOW,
        foundAt: NOW,
        contentHash: externalId,
      };
    }),
  );
  const [route] = await db
    .insert(routes)
    .values({
      projectId: project.id,
      match: {},
      outputType: 'webhook',
      outputConfig: 'invented-sealed-config',
    })
    .returning({ id: routes.id });
  if (route === undefined) throw new Error('No route');
  const [brief] = await db
    .insert(briefs)
    .values({ projectId: project.id, date: '2026-11-03', body: 'b', data: {} })
    .returning({ id: briefs.id });
  if (brief === undefined) throw new Error('No brief');
  return {
    workspaceId: row.id,
    projectId: project.id,
    routeId: route.id,
    briefId: brief.id,
  };
}

async function disconnectedLinear(target: {
  workspaceId: string;
  projectId: string;
}) {
  const seeded = await seedLinearRoute(db, KEY, {
    ...target,
    applicationId: linearApp,
    accessExpiresAt: LATER,
  });
  await db.insert(destinationRequests).values({
    owner: randomUUID(),
    connectionId: seeded.connectionId,
    projectId: target.projectId,
    routeId: seeded.routeId,
    generation: 1,
    connectionRevision: 1,
    applicationId: linearApp,
    operation: 'issue-create',
    issueId: randomUUID(),
    state: 'running',
    admittedAt: NOW,
    deadlineAt: LATER,
  });
  await db.delete(routes).where(eq(routes.id, seeded.routeId));
  await db
    .update(destinationConnections)
    .set({
      state: 'disconnected',
      disconnectedAt: NOW,
      credentials: null,
      accessExpiresAt: null,
    })
    .where(eq(destinationConnections.id, seeded.connectionId));
  return seeded;
}

async function settledDiscordCleanup(projectId: string) {
  await db.insert(providerCleanup).values({
    provider: 'discord',
    applicationId: discordApp,
    projectId,
    sourceKind: 'connection',
    sourceId: randomUUID(),
    sourceGeneration: 1,
    operation: 'discord-webhook-delete',
    state: 'manual',
    reason: 'attempts-exhausted',
    payload: 'invented-sealed-payload',
    finishedAt: NOW,
    createdAt: NOW,
    expiresAt: LATER,
  });
}

const present = async (id: string) =>
  (await db.select().from(workspaces).where(eq(workspaces.id, id))).length > 0;

function hold<T>(work: (release: Promise<void>) => Promise<T>) {
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked = (): void => undefined;
  const ready = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const done = work(
    (async () => {
      locked();
      await released;
    })(),
  );
  return { ready, release, done };
}

describe('purgeDeletedWorkspaces', () => {
  it('deletes a hidden workspace with its disconnected destination state and leaves others', async () => {
    const gone = await workspace('deleting');
    const kept = await workspace('active');
    const linear = await disconnectedLinear(gone);
    await db
      .update(destinationRequests)
      .set({
        state: 'finished',
        finishedAt: NOW,
        result: { accounting: 'recorded' },
      })
      .where(eq(destinationRequests.connectionId, linear.connectionId));
    await settledDiscordCleanup(gone.projectId);

    expect(await purgeDeletedWorkspaces(db, silent)).toBe(1);

    expect(await present(gone.workspaceId)).toBe(false);
    expect(await present(kept.workspaceId)).toBe(true);
    expect(
      await db
        .select()
        .from(providerCleanup)
        .where(eq(providerCleanup.applicationId, discordApp)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(destinationConnections)
        .where(eq(destinationConnections.id, linear.connectionId)),
    ).toEqual([]);
    expect(
      await db
        .select({ id: mentions.id })
        .from(mentions)
        .where(eq(mentions.projectId, kept.projectId)),
    ).toHaveLength(1);
  });

  it('waits while destination state is unresolved', async () => {
    const blocked = await workspace('deleting');
    await disconnectedLinear(blocked);
    expect(await purgeDeletedWorkspaces(db, silent)).toBe(0);
    expect(await present(blocked.workspaceId)).toBe(true);
  });

  it('deletes mentions in bounded batches before the workspace', async () => {
    const large = await workspace('deleting', PRUNE_HISTORY_ROWS + 1);
    expect(await purgeDeletedWorkspaces(db, silent)).toBe(0);
    expect(await present(large.workspaceId)).toBe(true);
    expect(
      await db
        .select({ id: mentions.id })
        .from(mentions)
        .where(eq(mentions.projectId, large.projectId)),
    ).toHaveLength(1);
    expect(await purgeDeletedWorkspaces(db, silent)).toBe(1);
    expect(await present(large.workspaceId)).toBe(false);
  });

  it('skips a workspace whose route is mid-send and still purges the next one', async () => {
    const sending = await workspace('deleting');
    const idle = await workspace('deleting');
    const held = hold((release) =>
      db.transaction(async (tx) => {
        await lockRoute(tx, sending.routeId);
        await release;
      }),
    );
    await held.ready;
    expect(await purgeDeletedWorkspaces(db, silent)).toBe(1);
    expect(await present(sending.workspaceId)).toBe(true);
    expect(await present(idle.workspaceId)).toBe(false);
    held.release();
    await held.done;
    expect(await purgeDeletedWorkspaces(db, silent)).toBe(1);
    expect(await present(sending.workspaceId)).toBe(false);
  });

  it('defers while a brief is still being sent', async () => {
    const mailing = await workspace('deleting');
    const held = hold((release) =>
      db.transaction(async (tx) => {
        await tx
          .select({ id: briefs.id })
          .from(briefs)
          .where(eq(briefs.id, mailing.briefId))
          .for('update');
        await release;
      }),
    );
    await held.ready;
    expect(await purgeDeletedWorkspaces(db, silent)).toBe(0);
    expect(await present(mailing.workspaceId)).toBe(true);
    held.release();
    await held.done;
    expect(await purgeDeletedWorkspaces(db, silent)).toBe(1);
  });

  it('defers while a late writer holds a project', async () => {
    const polling = await workspace('deleting');
    const held = hold((release) =>
      db.transaction(async (tx) => {
        await tx
          .select({ id: projects.id })
          .from(projects)
          .where(inArray(projects.id, [polling.projectId]))
          .for('key share');
        await release;
      }),
    );
    await held.ready;
    expect(await purgeDeletedWorkspaces(db, silent)).toBe(0);
    expect(await present(polling.workspaceId)).toBe(true);
    held.release();
    await held.done;
    expect(await purgeDeletedWorkspaces(db, silent)).toBe(1);
  });
});
