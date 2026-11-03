import {
  DEFAULT_WORKSPACE_ID,
  type Config,
  createDb,
  loadConfig,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase, testEnv } from '@openlisten/core/testing';
import { asc, eq } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { getLiveKeywordChoices } from '../lib/settings/queries/getLiveKeywordChoices.ts';
import { saveProjectAction } from '../lib/settings/actions/saveProjectAction.ts';
import { saveKeywordsAction } from '../lib/setup/saveKeywordsAction.ts';
import type { KeywordChoice } from '../lib/types.ts';

const { mockConfig, mockServerDb } = vi.hoisted(() => ({
  mockConfig: vi.fn<() => Config>(),
  mockServerDb: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionScope.ts', () => import('./fakes/actionScope.ts'));
vi.mock('../lib/auth/pageScope.ts', () => import('./fakes/pageScope.ts'));
vi.mock('../lib/auth/recheckScope.ts', () => import('./fakes/recheckScope.ts'));
vi.mock(
  '../lib/auth/liveAuthority.ts',
  () => import('./fakes/liveAuthority.ts'),
);
vi.mock('../lib/server/runtimeConfig.ts', () => ({
  runtimeConfig: () =>
    Promise.resolve({
      status: 'ok',
      config: mockConfig(),
      plan: null,
      revision: 0,
    }),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverPacks.ts', () => ({
  serverPacks: () =>
    Promise.resolve([{ id: 'ng', name: 'Nigeria', description: 'Local' }]),
}));

const { keywordSuggestions, projects, sources } = schema;
const ACTIVE = [
  'Zuripay',
  'Zuri pay',
  'transfer',
  'settlement',
  'payment',
  'payment APIs',
  'webhooks',
  'signature',
  'Node SDK',
  'reference',
  'pending',
];
const X_GAP = JSON.stringify({
  sinceId: '100',
  newestId: '200',
  untilId: '150',
  startTime: null,
});

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;

async function suggestions() {
  return db
    .select()
    .from(keywordSuggestions)
    .where(eq(keywordSuggestions.projectId, projectId))
    .orderBy(asc(keywordSuggestions.term));
}

async function stored() {
  const [row] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId));
  if (row === undefined) throw new Error('project is missing');
  return row;
}

function saveChoices(choices: KeywordChoice[]) {
  return saveProjectAction(projectId, { kind: 'keywords', choices });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
});

beforeEach(async () => {
  mockConfig.mockReturnValue(loadConfig({ ...testEnv(), X_BEARER_TOKEN: '' }));
  await db.delete(projects);
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Payments for Nigerian businesses',
      keywords: ACTIVE,
      negativeKeywords: ['job'],
      founderHandles: ['demo_founder'],
      packs: ['ng', 'ke'],
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('project was not created');
  projectId = project.id;
  await db.insert(keywordSuggestions).values([
    { projectId, term: 'Zuri pay', group: 'misspelling', status: 'pending' },
    { projectId, term: '#zuridebit', group: 'brand', status: 'pending' },
    {
      projectId,
      term: 'Zuripay checkout',
      group: 'brand',
      status: 'pending',
      position: 4,
    },
    { projectId, term: 'webhooks', group: 'competitor', status: 'accepted' },
    { projectId, term: 'zuripay app', group: 'brand', status: 'dismissed' },
  ]);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('getLiveKeywordChoices', () => {
  it('loads every active term from the project, and leaves pending-only terms in the inbox', async () => {
    const choices = await getLiveKeywordChoices(projectId);
    expect(
      choices.filter((choice) => choice.kept).map((choice) => choice.term),
    ).toEqual([...ACTIVE, 'job', '@demo_founder']);
    expect(choices.map((choice) => choice.term)).not.toContain('#zuridebit');
    expect(choices.find((choice) => choice.term === 'Zuri pay')).toMatchObject({
      kept: true,
    });
    expect(choices.find((choice) => choice.term === 'webhooks')).toMatchObject({
      group: 'competitor',
    });
    expect(
      choices.find((choice) => choice.term === 'zuripay app'),
    ).toMatchObject({ kept: false });
  });
});

describe('saveProjectAction for keywords', () => {
  it('saves an unchanged list without touching the columns or the inbox', async () => {
    const before = await suggestions();
    expect(await saveChoices(await getLiveKeywordChoices(projectId))).toBe(
      'ok',
    );
    expect(await stored()).toMatchObject({
      keywords: ACTIVE,
      negativeKeywords: ['job'],
      founderHandles: ['demo_founder'],
    });
    expect(await suggestions()).toEqual(before);
  });

  it('dismisses only a removed term, appending its row after the last position', async () => {
    const choices = await getLiveKeywordChoices(projectId);
    expect(
      await saveChoices(
        choices.map((choice) =>
          choice.term === 'settlement' ? { ...choice, kept: false } : choice,
        ),
      ),
    ).toBe('ok');
    expect((await stored()).keywords).not.toContain('settlement');
    const rows = await suggestions();
    expect(rows.find((row) => row.term === 'settlement')).toMatchObject({
      status: 'dismissed',
      position: 5,
    });
    expect(
      rows
        .filter((row) => row.term !== 'settlement')
        .map((row) => `${row.term}:${row.status}`)
        .sort(),
    ).toEqual(
      [
        '#zuridebit:pending',
        'webhooks:accepted',
        'Zuri pay:pending',
        'zuripay app:dismissed',
        'Zuripay checkout:pending',
      ].sort(),
    );
  });

  it('accepts a pending term added by hand, keeping its row', async () => {
    const [pending] = (await suggestions()).filter(
      (row) => row.term === 'Zuripay checkout',
    );
    expect(
      await saveChoices([
        ...(await getLiveKeywordChoices(projectId)),
        {
          term: 'zuripay CHECKOUT',
          group: 'brand',
          position: null,
          kept: true,
        },
      ]),
    ).toBe('ok');
    expect((await stored()).keywords).toContain('zuripay CHECKOUT');
    expect(
      (await suggestions()).find((row) => row.id === pending?.id),
    ).toMatchObject({ status: 'accepted', position: 4 });
  });

  it('turns a dismissed term back on without a second row', async () => {
    const choices = await getLiveKeywordChoices(projectId);
    expect(
      await saveChoices(
        choices.map((choice) =>
          choice.term === 'zuripay app' ? { ...choice, kept: true } : choice,
        ),
      ),
    ).toBe('ok');
    const rows = (await suggestions()).filter(
      (row) => row.term.toLowerCase() === 'zuripay app',
    );
    expect(rows).toEqual([
      expect.objectContaining({ status: 'accepted', group: 'brand' }),
    ]);
  });

  it('keeps negatives and founder handles in their own columns', async () => {
    const choices = await getLiveKeywordChoices(projectId);
    expect(
      await saveChoices(
        choices.map((choice) =>
          choice.term === 'job' ? { ...choice, kept: false } : choice,
        ),
      ),
    ).toBe('ok');
    expect(await stored()).toMatchObject({
      keywords: ACTIVE,
      negativeKeywords: [],
      founderHandles: ['demo_founder'],
    });
    expect(
      (await suggestions()).find((row) => row.term === 'job'),
    ).toMatchObject({ group: 'negative', status: 'dismissed' });
  });

  it('refuses a list with no keyword to listen for, writing nothing', async () => {
    const before = await suggestions();
    expect(
      await saveChoices(
        (await getLiveKeywordChoices(projectId)).map((choice) => ({
          ...choice,
          kept: choice.group === 'negative',
        })),
      ),
    ).toBe('no-keywords');
    expect((await stored()).keywords).toEqual(ACTIVE);
    expect(await suggestions()).toEqual(before);
  });

  it('leaves every source cursor as it was', async () => {
    await db.insert(sources).values([
      { projectId, type: 'hn', cursor: '1700000000', pollIntervalMinutes: 15 },
      { projectId, type: 'x', cursor: X_GAP, pollIntervalMinutes: 30 },
    ]);
    expect(
      await saveChoices([
        ...(await getLiveKeywordChoices(projectId)),
        { term: 'Zuripay card', group: 'brand', position: null, kept: true },
      ]),
    ).toBe('ok');
    const cursors = await db
      .select({ type: sources.type, cursor: sources.cursor })
      .from(sources)
      .where(eq(sources.projectId, projectId))
      .orderBy(asc(sources.type));
    expect(cursors).toEqual([
      { type: 'hn', cursor: '1700000000' },
      { type: 'x', cursor: X_GAP },
    ]);
  });

  it('refuses a change X would reject while X polls, writing nothing', async () => {
    mockConfig.mockReturnValue(
      loadConfig({ ...testEnv(), X_BEARER_TOKEN: 'x-token' }),
    );
    await db
      .update(projects)
      .set({ packs: [] })
      .where(eq(projects.id, projectId));
    await db
      .insert(sources)
      .values({ projectId, type: 'x', enabled: true, pollIntervalMinutes: 30 });
    const long = [...Array(30).keys()].map((index) => ({
      term: `Zuripay long phrase ${String(index)}`,
      group: 'brand' as const,
      position: null,
      kept: true,
    }));
    expect(
      await saveChoices([...(await getLiveKeywordChoices(projectId)), ...long]),
    ).toBe('x-query');
    expect((await stored()).keywords).toEqual(ACTIVE);
  });
});

describe('draft and live saves', () => {
  it('keeps setup saves off live projects and Settings saves off drafts', async () => {
    expect(await saveKeywordsAction(projectId, [])).toEqual({ ok: false });
    await db
      .update(projects)
      .set({ draft: true })
      .where(eq(projects.id, projectId));
    expect(
      await saveProjectAction(projectId, { kind: 'region', packs: [] }),
    ).toBe('invalid');
  });
});

describe('saveProjectAction for region packs', () => {
  it('keeps a pack the project already has, but refuses one that is not installed', async () => {
    expect(
      await saveProjectAction(projectId, { kind: 'region', packs: ['ke'] }),
    ).toBe('ok');
    expect((await stored()).packs).toEqual(['ke']);
    expect(
      await saveProjectAction(projectId, { kind: 'region', packs: ['br'] }),
    ).toBe('invalid');
    expect((await stored()).packs).toEqual(['ke']);
  });
});

describe('saveProjectAction for product details', () => {
  it('saves the details with the handle stored without @', async () => {
    expect(
      await saveProjectAction(projectId, {
        kind: 'product',
        product: {
          name: 'Zuripay Business',
          website: 'https://zuripay.example',
          description: 'Payments for Nigerian businesses',
          xHandle: '@zuripay_biz',
        },
      }),
    ).toBe('ok');
    expect(await stored()).toMatchObject({
      name: 'Zuripay Business',
      xHandle: 'zuripay_biz',
    });
  });
});
