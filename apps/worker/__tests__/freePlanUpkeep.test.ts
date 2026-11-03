import { randomUUID } from 'node:crypto';

import {
  DEFAULT_PLAN_LIMITS,
  createDb,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MS_PER_DAY } from '../src/constants.ts';
import { pauseIdleWorkspaces } from '../src/retention/pauseIdleWorkspaces.ts';
import { pruneRetention } from '../src/retention/pruneRetention.ts';

const { briefs, deliveries, mentions, projects, routes, workspaces } = schema;
const NOW = new Date('2026-11-03T12:00:00Z');
const { retentionDays, idlePauseDays } = DEFAULT_PLAN_LIMITS.free;
const ago = (days: number) => new Date(NOW.getTime() - days * MS_PER_DAY);
let testDb: TestDatabase;
let db: Db;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

async function workspace(plan: 'free' | 'unlimited', lastActiveAt = NOW) {
  const [row] = await db
    .insert(workspaces)
    .values({ name: `W ${randomUUID()}`, plan, lastActiveAt })
    .returning({ id: workspaces.id });
  if (row === undefined) throw new Error('No workspace');
  const [project] = await db
    .insert(projects)
    .values({ workspaceId: row.id, name: 'P', description: 'd' })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('No project');
  return { workspaceId: row.id, projectId: project.id };
}

async function mention(projectId: string, foundAt: Date) {
  const externalId = randomUUID();
  const [row] = await db
    .insert(mentions)
    .values({
      projectId,
      sourceType: 'hn',
      externalId,
      url: `https://example.test/${externalId}`,
      text: 'invented post',
      createdAt: foundAt,
      foundAt,
      contentHash: externalId,
    })
    .returning({ id: mentions.id });
  if (row === undefined) throw new Error('No mention');
  return row.id;
}

describe('pruneRetention', () => {
  it('deletes Free mentions, their deliveries and briefs past retention, and leaves Unlimited and recent data', async () => {
    const free = await workspace('free');
    const unlimited = await workspace('unlimited');
    const oldFree = await mention(free.projectId, ago(retentionDays + 1));
    const newFree = await mention(free.projectId, ago(retentionDays - 1));
    const oldUnlimited = await mention(
      unlimited.projectId,
      ago(retentionDays + 1),
    );
    const [route] = await db
      .insert(routes)
      .values({
        projectId: free.projectId,
        match: {},
        outputType: 'webhook',
        outputConfig: 'invented-sealed-config',
      })
      .returning({ id: routes.id });
    if (route === undefined) throw new Error('No route');
    await db.insert(deliveries).values({
      routeId: route.id,
      mentionId: oldFree,
      status: 'sent',
      updatedAt: NOW,
    });
    await db.insert(briefs).values([
      { projectId: free.projectId, date: '2026-09-01', body: 'b', data: {} },
      { projectId: free.projectId, date: '2026-11-01', body: 'b', data: {} },
      {
        projectId: unlimited.projectId,
        date: '2026-09-01',
        body: 'b',
        data: {},
      },
    ]);

    expect(await pruneRetention(db, NOW)).toBe(2);

    const left = await db
      .select({ id: mentions.id })
      .from(mentions)
      .where(inArray(mentions.id, [oldFree, newFree, oldUnlimited]));
    expect(left.map((row) => row.id).sort()).toEqual(
      [newFree, oldUnlimited].sort(),
    );
    expect(
      await db
        .select({ id: deliveries.id })
        .from(deliveries)
        .where(eq(deliveries.mentionId, oldFree)),
    ).toEqual([]);
    const kept = await db
      .select({ projectId: briefs.projectId, date: briefs.date })
      .from(briefs);
    expect(kept).toEqual(
      expect.arrayContaining([
        { projectId: free.projectId, date: '2026-11-01' },
        { projectId: unlimited.projectId, date: '2026-09-01' },
      ]),
    );
    expect(kept).toHaveLength(2);
  });
});

describe('pauseIdleWorkspaces', () => {
  it('pauses only Free workspaces idle past the limit, once', async () => {
    const idleFree = await workspace('free', ago(idlePauseDays + 1));
    const activeFree = await workspace('free', ago(idlePauseDays - 1));
    const idleUnlimited = await workspace('unlimited', ago(idlePauseDays + 1));

    expect(await pauseIdleWorkspaces(db, NOW)).toBe(1);
    expect(await pauseIdleWorkspaces(db, NOW)).toBe(0);

    const rows = await db
      .select({ id: workspaces.id, pausedAt: workspaces.pausedAt })
      .from(workspaces)
      .where(
        inArray(workspaces.id, [
          idleFree.workspaceId,
          activeFree.workspaceId,
          idleUnlimited.workspaceId,
        ]),
      );
    expect(
      Object.fromEntries(rows.map((row) => [row.id, row.pausedAt])),
    ).toEqual({
      [idleFree.workspaceId]: NOW,
      [activeFree.workspaceId]: null,
      [idleUnlimited.workspaceId]: null,
    });
  });
});
