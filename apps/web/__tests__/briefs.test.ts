import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { briefHistory } from '../lib/briefs/briefHistory.ts';
import { briefOn } from '../lib/briefs/briefOn.ts';

const { mockLoggerError, mockServerDb } = vi.hoisted(() => ({
  mockLoggerError: vi.fn(),
  mockServerDb: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ error: mockLoggerError }),
}));

const { briefs, projects } = schema;

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let mine: string;
let theirs: string;

function brief(projectId: string, date: string) {
  return {
    project: { id: projectId, name: 'Zuripay' },
    date,
    periodStart: `${date}T00:00:00.000Z`,
    periodEnd: `${date}T23:59:00.000Z`,
    mentionsSeen: 3,
    relevantCount: 0,
    overview: null,
    groups: [],
    actions: [],
    quiet: true,
  };
}

async function project(name: string): Promise<string> {
  const [row] = await db
    .insert(projects)
    .values({ workspaceId: DEFAULT_WORKSPACE_ID, name, description: name })
    .returning({ id: projects.id });
  if (row === undefined) throw new Error('project insert returned no row');
  return row.id;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
  mine = await project('mine');
  theirs = await project('theirs');
  await db.insert(briefs).values([
    {
      projectId: mine,
      date: '2026-10-13',
      body: 'b',
      data: brief(mine, '2026-10-13'),
    },
    { projectId: mine, date: '2026-10-14', body: 'b', data: { broken: true } },
    {
      projectId: theirs,
      date: '2026-10-12',
      body: 'b',
      data: brief(theirs, '2026-10-12'),
    },
  ]);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('brief lookups', () => {
  it('skips and logs a stored brief that no longer matches the schema', async () => {
    expect((await briefHistory(mine)).map((entry) => entry.date)).toEqual([
      '2026-10-13',
    ]);
    expect(mockLoggerError).toHaveBeenCalled();
  });

  it('finds a brief by date only inside its own project', async () => {
    expect(await briefOn(mine, '2026-10-13')).toMatchObject({
      date: '2026-10-13',
    });
    expect(await briefOn(mine, '2026-10-12')).toBeNull();
    expect(await briefOn(mine, '2026-10-14')).toBeNull();
  });
});
