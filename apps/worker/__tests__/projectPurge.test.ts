import { randomBytes, randomUUID } from 'node:crypto';

import {
  createDb,
  createLogger,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase, seedLinearRoute } from '@openlisten/core/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PRUNE_HISTORY_ROWS } from '../src/constants.ts';
import { purgeDeletedProjects } from '../src/retention/purgeDeletedProjects.ts';

const {
  briefs,
  destinationConnections,
  destinationRequests,
  mentions,
  oauthApplications,
  projects,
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
let workspaceId: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  const apps = await db
    .insert(oauthApplications)
    .values([
      { provider: 'linear', generation: 1, enabled: true, secrets: 'sealed' },
    ])
    .returning({ id: oauthApplications.id });
  linearApp = apps[0]?.id ?? '';
});

beforeEach(async () => {
  await db.delete(destinationRequests);
  await db.delete(routes);
  await db.delete(destinationConnections);
  await db.delete(workspaces);
  const [row] = await db
    .insert(workspaces)
    .values({ name: 'Northwind' })
    .returning({ id: workspaces.id });
  workspaceId = row?.id ?? '';
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

async function project(deleted: boolean, mentionCount = 1) {
  const [row] = await db
    .insert(projects)
    .values({
      workspaceId,
      name: 'P',
      description: 'd',
      deletedAt: deleted ? NOW : null,
    })
    .returning({ id: projects.id });
  if (row === undefined) throw new Error('No project');
  await db.insert(mentions).values(
    Array.from({ length: mentionCount }, () => {
      const externalId = randomUUID();
      return {
        projectId: row.id,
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
  await db.insert(routes).values({
    projectId: row.id,
    match: {},
    outputType: 'webhook',
    outputConfig: 'invented-sealed-config',
  });
  await db
    .insert(briefs)
    .values({ projectId: row.id, date: '2026-11-03', body: 'b', data: {} });
  return { workspaceId, projectId: row.id };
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

const present = async (id: string) =>
  (await db.select().from(projects).where(eq(projects.id, id))).length > 0;

const mentionsOf = async (id: string) =>
  db
    .select({ id: mentions.id })
    .from(mentions)
    .where(eq(mentions.projectId, id));

describe('purgeDeletedProjects', () => {
  it('removes a deleted project and leaves its live peer and workspace', async () => {
    const gone = await project(true);
    const kept = await project(false);
    expect(await purgeDeletedProjects(db, silent)).toBe(1);
    expect(await present(gone.projectId)).toBe(false);
    expect(await present(kept.projectId)).toBe(true);
    expect(await mentionsOf(kept.projectId)).toHaveLength(1);
    expect(
      await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)),
    ).toHaveLength(1);
  });

  it('waits while destination state is unresolved', async () => {
    const blocked = await project(true);
    await disconnectedLinear(blocked);
    expect(await purgeDeletedProjects(db, silent)).toBe(0);
    expect(await present(blocked.projectId)).toBe(true);
  });

  it('deletes mentions in bounded batches before the project', async () => {
    const large = await project(true, PRUNE_HISTORY_ROWS + 1);
    expect(await purgeDeletedProjects(db, silent)).toBe(0);
    expect(await mentionsOf(large.projectId)).toHaveLength(1);
    expect(await purgeDeletedProjects(db, silent)).toBe(1);
    expect(await present(large.projectId)).toBe(false);
  });
});
