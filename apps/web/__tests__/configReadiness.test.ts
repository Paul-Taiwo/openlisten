import { randomBytes } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  LEGACY_SETTINGS_PROVENANCE,
  budgetMonth,
  createDb,
  createRedis,
  encryptSecret,
  importSettings,
  loadBootstrapConfig,
  readSettings,
  runMigrations,
  schema,
  writeSettings,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { eq } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { getBudget } from '../lib/budget/queries/getBudget.ts';
import { editCapAction } from '../lib/budget/actions/editCapAction.ts';
import { recordedSpend } from '../lib/budget/recordedSpend.ts';
import { briefHistory } from '../lib/briefs/briefHistory.ts';
import { briefOn } from '../lib/briefs/briefOn.ts';
import { projectSchedule } from '../lib/briefs/projectSchedule.ts';
import { testRouteAction } from '../lib/routes/actions/testRouteAction.ts';
import { readyConfig } from '../lib/server/readyConfig.ts';
import { runtimeConfig } from '../lib/server/runtimeConfig.ts';
import { settingsDb } from '../lib/server/settingsDb.ts';
import { ownerContext } from './fakes/ownerContext.ts';
import type * as Constants from '../lib/constants.ts';

const { mockDb, mockConfig, mockSendDigest, mockCheckLinearTeam } = vi.hoisted(
  () => ({
    mockDb: vi.fn(),
    mockConfig: vi.fn(),
    mockSendDigest: vi.fn(),
    mockCheckLinearTeam: vi.fn(),
  }),
);

const { routeTestsKey } = vi.hoisted(() => ({
  routeTestsKey: `web:route-tests:test:${globalThis.crypto.randomUUID()}`,
}));
vi.mock('../lib/constants.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Constants>()),
  ROUTE_TESTS_KEY: routeTestsKey,
}));
vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionScope.ts', () => import('./fakes/actionScope.ts'));
vi.mock('../lib/auth/recheckScope.ts', () => import('./fakes/recheckScope.ts'));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockDb }));
vi.mock('../lib/projects/selectedProjectId.ts', () => ({
  selectedProjectId: () => Promise.resolve(null),
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock('@openlisten/outputs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/outputs')>()),
  checkLinearTeam: mockCheckLinearTeam,
  sendDigest: mockSendDigest,
}));

const {
  briefs,
  budgets,
  instanceSettings,
  projects,
  routes,
  workspaceSettings,
} = schema;
const KEY = randomBytes(32).toString('base64');
const NOW = new Date('2026-10-16T09:00:00Z');
const SLACK = {
  kind: 'slack' as const,
  webhookUrl: 'https://hooks.slack.com/services/invented',
};
const allow = { authorize: () => Promise.resolve(true) };

let imported: Awaited<ReturnType<typeof createTestDatabase>>;
let pending: Awaited<ReturnType<typeof createTestDatabase>>;
let importedDb: ReturnType<typeof createDb>;
let pendingDb: ReturnType<typeof createDb>;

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

async function newProject(db: ReturnType<typeof createDb>, name: string) {
  const [row] = await db
    .insert(projects)
    .values({ workspaceId: DEFAULT_WORKSPACE_ID, name, description: name })
    .returning({ id: projects.id });
  if (row === undefined) throw new Error('project insert returned no row');
  await db.insert(briefs).values({
    projectId: row.id,
    date: '2026-10-15',
    body: 'b',
    data: brief(row.id, '2026-10-15'),
  });
  await db.insert(budgets).values({
    projectId: row.id,
    provider: 'x',
    month: budgetMonth(NOW),
    capUsd: 10,
    spentUsd: 1.75,
    perQuery: { '"zuripay"': 1.25, '"zuripay app"': 0.5 },
  });
  return row.id;
}

beforeAll(async () => {
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  imported = await createTestDatabase();
  pending = await createTestDatabase();
  await runMigrations(imported.url);
  await runMigrations(pending.url);
  importedDb = createDb(imported.url);
  pendingDb = createDb(pending.url);
  await initializeSettings(importedDb, { ...testEnv(), ENCRYPTION_KEY: KEY });
});

beforeEach(() => {
  mockConfig.mockReturnValue({
    ...loadBootstrapConfig(),
    APP_URL: 'http://localhost:3457',
    ENCRYPTION_KEY: KEY,
  });
  mockSendDigest.mockReset();
  mockCheckLinearTeam.mockReset();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  const redis = createRedis(loadBootstrapConfig().REDIS_URL);
  try {
    const owned = await redis.keys(`${routeTestsKey}*`);
    if (owned.length > 0) await redis.del(...owned);
  } finally {
    await redis.quit();
  }
  await importedDb.$client.end();
  await pendingDb.$client.end();
  await imported.drop();
  await pending.drop();
});

describe('healthy settings with one unreadable route', () => {
  it('keeps budget reads, cap edits and schedules working, and still refuses outbound tests', async () => {
    mockDb.mockReturnValue(importedDb);
    const env = { ...testEnv(), ENCRYPTION_KEY: KEY };
    expect(
      await writeSettings(
        importedDb,
        env,
        DEFAULT_WORKSPACE_ID,
        { set: { BRIEF_TIME: '07:15' }, clear: [], revision: 1 },
        NOW,
        allow,
      ),
    ).toBe('ok');
    const own = await newProject(importedDb, 'Zuripay');
    const plain = await newProject(importedDb, 'Ledgerly');
    await importedDb
      .update(projects)
      .set({ briefTime: '06:30', briefTimezone: 'Africa/Lagos' })
      .where(eq(projects.id, own));
    await importedDb.insert(routes).values({
      projectId: own,
      match: {},
      outputType: 'slack',
      outputConfig: 'v2.sealed.elsewhere',
    });
    expect((await settingsDb(ownerContext)).state).toBe('routes-unreadable');
    const ready = await readyConfig(ownerContext);
    if (ready === null) throw new Error('config should be readable');
    expect((await getBudget(ready, own, NOW)).recorded).toBe(true);
    expect(await editCapAction(own, 'x', 4, null)).toBe('ok');
    const [capped] = await importedDb
      .select({ xCapUsd: projects.xCapUsd })
      .from(projects)
      .where(eq(projects.id, own));
    expect(capped?.xCapUsd).toBe(4);
    expect(await projectSchedule(ownerContext, own)).toMatchObject({
      time: '06:30',
      timezone: 'Africa/Lagos',
    });
    expect(await projectSchedule(ownerContext, plain)).toMatchObject({
      time: '07:15',
    });
    expect((await runtimeConfig(ownerContext)).status).toBe('unreadable');
    expect(await testRouteAction(own, SLACK, null)).toBe('unavailable');
    expect(mockSendDigest).not.toHaveBeenCalled();
    expect(mockCheckLinearTeam).not.toHaveBeenCalled();
  });

  it('keeps saved briefs readable when workspace settings cannot be read', async () => {
    mockDb.mockReturnValue(importedDb);
    const [project] = await importedDb
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.name, 'Zuripay'));
    if (project === undefined) throw new Error('project missing');
    const [row] = await importedDb.select().from(workspaceSettings);
    if (row === undefined) throw new Error('settings missing');
    await importedDb
      .update(workspaceSettings)
      .set({ value: 'v2.not.readable.here' });
    try {
      expect(await readyConfig(ownerContext)).toBeNull();
      expect(await projectSchedule(ownerContext, project.id)).toBeNull();
      expect(
        (await briefHistory(project.id)).map((entry) => entry.date),
      ).toEqual(['2026-10-15']);
      expect((await briefOn(project.id, '2026-10-15'))?.date).toBe(
        '2026-10-15',
      );
    } finally {
      await importedDb.update(workspaceSettings).set({ value: row.value });
    }
  });
});

describe('before the settings import', () => {
  it('reads history without touching settings, then the import splits the legacy row', async () => {
    mockDb.mockReturnValue(pendingDb);
    await pendingDb.insert(workspaceSettings).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      value: encryptSecret(
        JSON.stringify({
          GITHUB_TOKEN: 'invented-token',
          BLUESKY_HANDLE: 'me.bsky.social',
        }),
        KEY,
      ),
      revision: 3,
      updatedAt: new Date('2026-09-01T08:00:00Z'),
      legacyContext: LEGACY_SETTINGS_PROVENANCE,
    });
    const own = await newProject(pendingDb, 'Zuripay');
    const snapshot = async () => ({
      settings: await pendingDb.select().from(workspaceSettings),
      instance: await pendingDb.select().from(instanceSettings),
    });
    const before = await snapshot();
    await settingsDb(ownerContext);
    expect(await readyConfig(ownerContext)).toBeNull();
    expect(await projectSchedule(ownerContext, own)).toBeNull();
    expect(await recordedSpend(own, NOW)).toEqual({
      providers: [
        { provider: 'x', spentUsd: 1.75 },
        { provider: 'llm', spentUsd: 0 },
      ],
      queries: [
        { query: '"zuripay"', spentUsd: 1.25 },
        { query: '"zuripay app"', spentUsd: 0.5 },
      ],
    });
    expect((await briefHistory(own)).map((entry) => entry.date)).toEqual([
      '2026-10-15',
    ]);
    expect((await briefOn(own, '2026-10-15'))?.date).toBe('2026-10-15');
    expect(await snapshot()).toEqual(before);
    expect(
      await importSettings(
        pendingDb,
        {
          DATABASE_URL: pending.url,
          REDIS_URL: process.env.REDIS_URL,
          ENCRYPTION_KEY: KEY,
        },
        { dryRun: false, now: NOW, limits: {} },
      ),
    ).toMatchObject({ status: 'done' });
    const [row] = await pendingDb.select().from(workspaceSettings);
    expect(row).toMatchObject({
      legacyContext: null,
      options: { BLUESKY_HANDLE: 'me.bsky.social' },
      revision: 4,
    });
    expect(row?.value).not.toContain('invented-token');
    expect(await readSettings(pendingDb, KEY, DEFAULT_WORKSPACE_ID)).toEqual({
      status: 'ok',
      secrets: { GITHUB_TOKEN: 'invented-token' },
      options: { BLUESKY_HANDLE: 'me.bsky.social' },
      revision: 4,
    });
    const [instance] = await pendingDb.select().from(instanceSettings);
    expect(instance?.envImportedAt).toEqual(NOW);
  });
});
