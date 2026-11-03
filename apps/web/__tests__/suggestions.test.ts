import { randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  type Config,
  type AdminLimits,
  createDb,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase, testConfig } from '@openlisten/core/testing';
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

import { shellData } from '../lib/shell/shellData.ts';
import { acceptSuggestionAction } from '../lib/suggestions/actions/acceptSuggestionAction.ts';
import { dismissSuggestionAction } from '../lib/suggestions/actions/dismissSuggestionAction.ts';
import { suggestionEvidenceAction } from '../lib/suggestions/actions/suggestionEvidenceAction.ts';
import { getSuggestions } from '../lib/suggestions/queries/getSuggestions.ts';
import { ownerContext } from './fakes/ownerContext.ts';

const { mockConfig, mockLimits, mockServerDb } = vi.hoisted(() => ({
  mockConfig: vi.fn<() => Config>(),
  mockLimits: vi.fn<() => AdminLimits>(),
  mockServerDb: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionScope.ts', () => import('./fakes/actionScope.ts'));
vi.mock('../lib/auth/authorizedScope.ts', async () => ({
  authorizedScope: (await import('./fakes/actionScope.ts')).actionScope,
}));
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
      limits: mockLimits(),
      plan: null,
      revision: 0,
    }),
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverPacks.ts', () => ({
  serverPacks: () => Promise.resolve([]),
}));

const { keywordSuggestions, mentions, projects, sources } = schema;
const NOW = new Date('2026-10-14T07:00:00Z');

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;

async function newProject(values: Partial<typeof projects.$inferInsert> = {}) {
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Payments',
      keywords: ['Zuripay'],
      ...values,
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('project was not created');
  return project.id;
}

async function suggest(
  term: string,
  values: Partial<typeof keywordSuggestions.$inferInsert> = {},
  project = projectId,
) {
  const [row] = await db
    .insert(keywordSuggestions)
    .values({ projectId: project, term, group: 'brand', ...values })
    .returning({ id: keywordSuggestions.id });
  if (row === undefined) throw new Error('suggestion was not created');
  return row.id;
}

async function mention(project = projectId) {
  const [row] = await db
    .insert(mentions)
    .values({
      projectId: project,
      sourceType: 'x',
      externalId: randomUUID(),
      url: `https://x.com/i/web/status/${randomUUID()}`,
      author: 'someone',
      text: 'ZuriPee charged me twice',
      createdAt: NOW,
      contentHash: randomUUID(),
    })
    .returning({ id: mentions.id });
  if (row === undefined) throw new Error('mention was not created');
  return row.id;
}

async function keywords() {
  const [row] = await db
    .select({ keywords: projects.keywords })
    .from(projects)
    .where(eq(projects.id, projectId));
  return row?.keywords;
}

async function status(id: string) {
  const [row] = await db
    .select({ status: keywordSuggestions.status })
    .from(keywordSuggestions)
    .where(eq(keywordSuggestions.id, id));
  return row?.status;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
});

beforeEach(async () => {
  const { config, limits } = testConfig();
  mockConfig.mockReturnValue(config);
  mockLimits.mockReturnValue(limits);
  await db.delete(projects);
  projectId = await newProject();
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('acceptSuggestionAction', () => {
  it('adds the term by id and then reports the card as already handled', async () => {
    const id = await suggest('ZuriPee', { group: 'misspelling' });
    expect(await acceptSuggestionAction(projectId, id)).toBe('ok');
    expect(await keywords()).toEqual(['Zuripay', 'ZuriPee']);
    expect(await status(id)).toBe('accepted');
    expect(await acceptSuggestionAction(projectId, id)).toBe('resolved');
    expect(await dismissSuggestionAction(projectId, id)).toBe('resolved');
    expect(await status(id)).toBe('accepted');
  });

  it('does not add a second copy of a term that is already active', async () => {
    const id = await suggest('ZURIPAY');
    expect(await acceptSuggestionAction(projectId, id)).toBe('ok');
    expect(await keywords()).toEqual(['Zuripay']);
  });

  it('refuses old founder and negative rows and malformed handles, writing nothing', async () => {
    const founder = await suggest('@demo_founder', { group: 'founder' });
    const negative = await suggest('jobs', { group: 'negative' });
    const malformed = await suggest('@not a handle!', { group: 'handle' });
    for (const id of [founder, negative, malformed]) {
      expect(await acceptSuggestionAction(projectId, id)).toBe('invalid');
      expect(await status(id)).toBe('pending');
    }
    expect(await keywords()).toEqual(['Zuripay']);
    const handle = await suggest('@zuripay_help', { group: 'handle' });
    expect(await acceptSuggestionAction(projectId, handle)).toBe('ok');
    expect(await keywords()).toContain('@zuripay_help');
  });

  it('counts negatives and founder handles toward the list limit', async () => {
    await db
      .update(projects)
      .set({
        keywords: [...Array(198).keys()].map(
          (index) => `term ${String(index)}`,
        ),
        negativeKeywords: ['jobs'],
        founderHandles: ['alice'],
      })
      .where(eq(projects.id, projectId));
    const fresh = await suggest('ZuriPee');
    expect(await acceptSuggestionAction(projectId, fresh)).toBe('full');
    expect(await status(fresh)).toBe('pending');
    const active = await suggest('TERM 5');
    expect(await acceptSuggestionAction(projectId, active)).toBe('ok');
  });

  it('refuses a term X would reject while X polls, writing nothing', async () => {
    mockConfig.mockReturnValue(
      testConfig({ X_BEARER_TOKEN: 'x-token' }).config,
    );
    await db.insert(sources).values({
      projectId,
      type: 'x',
      enabled: true,
      pollIntervalMinutes: 30,
    });
    await db
      .update(projects)
      .set({
        keywords: [...Array(25).keys()].map(
          (index) => `Zuripay long phrase ${String(index)}`,
        ),
      })
      .where(eq(projects.id, projectId));
    const id = await suggest('Zuripay another long phrase');
    expect(await acceptSuggestionAction(projectId, id)).toBe('x-query');
    expect(await status(id)).toBe('pending');
  });

  it('refuses another project’s suggestion and a draft project', async () => {
    const otherId = await newProject({ name: 'Ledgerly' });
    const theirs = await suggest('Ledger', {}, otherId);
    expect(await acceptSuggestionAction(projectId, theirs)).toBe('invalid');
    expect(await status(theirs)).toBe('pending');
    await db
      .update(projects)
      .set({ draft: true })
      .where(eq(projects.id, projectId));
    const mine = await suggest('ZuriPee');
    expect(await acceptSuggestionAction(projectId, mine)).toBe('invalid');
  });
});

describe('dismissSuggestionAction', () => {
  it('marks the card dismissed and keeps the row', async () => {
    const id = await suggest('ZuriPee');
    expect(await dismissSuggestionAction(projectId, id)).toBe('ok');
    expect(await status(id)).toBe('dismissed');
    expect(await acceptSuggestionAction(projectId, id)).toBe('resolved');
    expect(await keywords()).toEqual(['Zuripay']);
  });
});

describe('suggestionEvidenceAction', () => {
  it('lists only this project’s evidence and refuses a draft project', async () => {
    const otherId = await newProject({ name: 'Ledgerly' });
    const own = await mention();
    const foreign = await mention(otherId);
    const id = await suggest('ZuriPee', { evidence: [own, foreign] });
    const outcome = await suggestionEvidenceAction(projectId, id);
    expect(
      outcome.status === 'ok' ? outcome.mentions.map((m) => m.id) : [],
    ).toEqual([own]);
    await db
      .update(projects)
      .set({ draft: true })
      .where(eq(projects.id, projectId));
    expect(await suggestionEvidenceAction(projectId, id)).toEqual({
      status: 'missing',
    });
  });
});

describe('getSuggestions and the nav count', () => {
  it('lists pending cards newest first and counts only this project’s evidence', async () => {
    const own = await mention();
    const otherId = await newProject({ name: 'Ledgerly' });
    const foreign = await mention(otherId);
    await suggest('older', { suggestedAt: new Date('2026-10-01T00:00:00Z') });
    await suggest('newer', {
      suggestedAt: new Date('2026-10-10T00:00:00Z'),
      evidence: [own, foreign, randomUUID()],
    });
    await suggest('legacy');
    await suggest('gone', { status: 'dismissed' });
    await suggest('theirs', {}, otherId);
    const data = await getSuggestions(testConfig(), projectId, NOW);
    expect(data.cards.map((card) => [card.term, card.evidenceCount])).toEqual([
      ['newer', 1],
      ['older', 0],
      ['legacy', 0],
    ]);
    await db
      .insert(schema.users)
      .values({
        id: ownerContext.principal.userId,
        email: 'owner@example.test',
        passwordHash: 'invented-hash',
        superAdmin: true,
        passwordChangedAt: NOW,
      })
      .onConflictDoNothing();
    const shell = await shellData(
      {
        actor: { userId: ownerContext.principal.userId, superAdmin: true },
        workspace: {
          id: ownerContext.workspaceId,
          name: 'Default workspace',
          role: ownerContext.role,
        },
        workspaces: [],
        resumed: false,
      },
      {
        all: [{ id: projectId, name: 'Zuripay', packs: [], sample: false }],
        current: { id: projectId, name: 'Zuripay', packs: [], sample: false },
      },
      NOW,
    );
    expect(shell.suggestionCount).toBe(3);
  });

  it("counts only each project's own enabled sources in the shell", async () => {
    const [workspace] = await db
      .insert(schema.workspaces)
      .values({ name: 'Ledgerly' })
      .returning({ id: schema.workspaces.id });
    if (workspace === undefined) throw new Error('setup');
    const otherId = await newProject({
      name: 'Ledgerly',
      workspaceId: workspace.id,
    });
    await db.insert(sources).values([
      { projectId, type: 'hn', config: {} },
      { projectId, type: 'lobsters', config: {} },
      { projectId, type: 'github', config: {}, enabled: false },
      { projectId: otherId, type: 'hn', config: {} },
    ]);
    await db
      .insert(schema.users)
      .values({
        id: ownerContext.principal.userId,
        email: 'owner@example.test',
        passwordHash: 'invented-hash',
        superAdmin: true,
        passwordChangedAt: NOW,
      })
      .onConflictDoNothing();
    const countFor = async (id: string, name: string, workspaceId: string) =>
      (
        await shellData(
          {
            actor: { userId: ownerContext.principal.userId, superAdmin: true },
            workspace: { id: workspaceId, name, role: ownerContext.role },
            workspaces: [],
            resumed: false,
          },
          {
            all: [{ id, name, packs: [], sample: false }],
            current: { id, name, packs: [], sample: false },
          },
          NOW,
        )
      ).sourceCount;
    expect(await countFor(projectId, 'Zuripay', ownerContext.workspaceId)).toBe(
      2,
    );
    expect(await countFor(otherId, 'Ledgerly', workspace.id)).toBe(1);
  });
});
