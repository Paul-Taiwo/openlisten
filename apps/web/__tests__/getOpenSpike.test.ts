import { randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { getOpenSpike } from '../lib/feed/queries/getOpenSpike.ts';

const { mockServerDb, mockError } = vi.hoisted(() => ({
  mockServerDb: vi.fn(),
  mockError: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ error: mockError }),
}));

const { projects, spikes } = schema;
const NOW = new Date('2026-10-14T12:00:00Z');
const MINUTE = 60_000;
const at = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
let dispose = () => Promise.resolve();

function post(index: number, summary: string | null) {
  return {
    url: `https://example.com/${String(index)}`,
    sourceType: 'x',
    author: `person${String(index)}`,
    text: `raw ${String(index)}`,
    summary,
    label: 'double_debit',
    relevance: 90,
    createdAt: NOW,
    foundersTagged: [],
  };
}

function alert(forProject: string, mentions: number, detected = -10) {
  return {
    project: { id: forProject, name: 'Zuripay' },
    detectedAt: at(detected),
    windowMinutes: 60,
    mentions,
    authors: 9,
    weightedCount: mentions,
    baselinePerWindow: 1,
    founderTags: 0,
    labelCounts: [{ label: 'double_debit', count: mentions }],
    topPosts: [
      post(1, 'summary 1'),
      post(2, null),
      post(3, null),
      post(4, null),
    ],
    surge: null,
  };
}

async function spike(detected: number, cooldown: number, data: unknown) {
  await db.insert(spikes).values({
    projectId,
    detectedAt: at(detected),
    cooldownUntil: at(cooldown),
    alert: data,
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  dispose = testDb.drop;
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  dispose = async () => {
    try {
      await db.$client.end();
    } finally {
      await testDb.drop();
    }
  };
  mockServerDb.mockReturnValue(db);
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'payments',
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('project insert returned no row');
  projectId = project.id;
});

beforeEach(async () => {
  mockError.mockReset();
  await db.delete(spikes);
});

afterAll(async () => {
  await dispose();
});

describe('getOpenSpike', () => {
  it('returns the latest pile-on detected by now whose cooldown has not ended', async () => {
    await spike(-90, 30, alert(projectId, 11, -90));
    await spike(-10, 170, alert(projectId, 22));
    await spike(1, 180, alert(projectId, 33, 1));
    const open = await getOpenSpike(projectId, NOW);
    expect(open?.mentions).toBe(22);
    expect(open?.topPosts.map(({ url, text }) => [url, text])).toEqual([
      ['https://example.com/1', 'summary 1'],
      ['https://example.com/2', 'raw 2'],
      ['https://example.com/3', 'raw 3'],
    ]);
  });

  it('treats a cooldown ending exactly now as over', async () => {
    await spike(-60, 0, alert(projectId, 11, -60));
    expect(await getOpenSpike(projectId, NOW)).toBeNull();
  });

  it.each([
    { name: 'unreadable', data: { not: 'an alert' } },
    { name: 'for another project', data: alert(randomUUID(), 11) },
    {
      name: 'detected at another time',
      data: { ...alert(projectId, 11), detectedAt: at(-11) },
    },
  ])('hides and logs an alert that is $name', async ({ data }) => {
    await spike(-10, 170, data);
    expect(await getOpenSpike(projectId, NOW)).toBeNull();
    expect(mockError).toHaveBeenCalledTimes(1);
  });
});
