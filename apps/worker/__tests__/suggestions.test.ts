import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createLogger,
  createRedis,
  runMigrations,
  schema,
  stoppedWork,
  type Db,
  type OutboundFetch,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  testConfig,
  testEnv,
} from '@openlisten/core/testing';
import type { LlmOutcome, LlmProvider, LlmRequest } from '@openlisten/llm';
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

import {
  MS_PER_DAY,
  MS_PER_HOUR,
  SUGGEST_DISCOVER_JOB,
} from '../src/constants.ts';
import { discoverSuggestions } from '../src/suggestions/discoverSuggestions.ts';
import { planSuggestionJobs } from '../src/suggestions/planSuggestionJobs.ts';
import { jobLlm } from '../src/runtime/jobLlm.ts';
import { admitted } from './fakes/admitted.ts';
import type { SuggestDeps } from '../src/types.ts';

const now = new Date('2026-10-14T07:00:00Z');
const { config, limits } = testConfig(
  { LLM_MONTHLY_BUDGET_USD: '5', BRIEF_MIN_RELEVANCE: '50' },
  { ...testEnv(), ENCRYPTION_KEY: randomBytes(32).toString('base64') },
);
const redis = createRedis(config.REDIS_URL);
const usage = { inputTokens: 1000, outputTokens: 500 };
let testDb: TestDatabase;
let db: Db;
let projectId: string;

function fakeLlm(
  answer: (request: LlmRequest<unknown>) => unknown,
  during: () => Promise<void> = () => Promise.resolve(),
) {
  const calls: LlmRequest<unknown>[] = [];
  const provider: LlmProvider = {
    model: 'fake',
    billedCallsPerRequest: 1,
    complete: (async (
      request: LlmRequest<unknown>,
    ): Promise<LlmOutcome<unknown>> => {
      calls.push(request);
      await during();
      const parsed = request.schema.safeParse(answer(request));
      return parsed.success
        ? { status: 'ok', value: parsed.data, usage }
        : { status: 'invalid', usage };
    }) as LlmProvider['complete'],
  };
  return {
    calls,
    llm: { provider, priceInputPerMtok: 2, priceOutputPerMtok: 10 },
  };
}

function deps(overrides: Partial<SuggestDeps> = {}): SuggestDeps {
  return {
    db,
    redis,
    llm: null,
    config,
    limits,
    logger: createLogger({ name: 'test', level: 'silent' }),
    now: () => now,
    ...overrides,
  };
}

async function post(text: string, project = projectId) {
  const [row] = await db
    .insert(schema.mentions)
    .values({
      projectId: project,
      sourceType: 'x',
      externalId: randomUUID(),
      url: `https://x.com/i/web/status/${randomUUID()}`,
      author: 'someone',
      text,
      createdAt: new Date(now.getTime() - MS_PER_HOUR),
      contentHash: randomUUID(),
      label: 'complaint',
      parentLabel: 'complaint',
      sentiment: 'negative',
      relevance: 90,
    })
    .returning({ id: schema.mentions.id });
  if (!row) throw new Error('no mention');
  return row.id;
}

async function suggestions() {
  return db
    .select()
    .from(schema.keywordSuggestions)
    .where(eq(schema.keywordSuggestions.projectId, projectId))
    .orderBy(asc(schema.keywordSuggestions.term));
}

async function scannedAt() {
  const [row] = await db
    .select({ at: schema.projects.suggestedAt })
    .from(schema.projects)
    .where(eq(schema.projects.id, projectId));
  return row?.at ?? null;
}

const answer = (terms: { term: string; kind: string }[]) => () => ({
  suggestions: terms.map((term) => ({ ...term, refs: ['p1'] })),
});

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

beforeEach(async () => {
  await db.delete(schema.projects);
  const [project] = await db
    .insert(schema.projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'A payments app',
      keywords: ['Zuripay'],
      founderHandles: ['alice'],
    })
    .returning({ id: schema.projects.id });
  if (!project) throw new Error('no project');
  projectId = project.id;
});

afterAll(async () => {
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

describe('discoverSuggestions', () => {
  it('stores grounded new terms as pending, after the last position, with evidence', async () => {
    const mention = await post('ZuriPee charged me and ZuriCash too');
    await db.insert(schema.keywordSuggestions).values({
      projectId,
      term: 'zuricash',
      group: 'brand',
      status: 'dismissed',
      position: 7,
    });
    const { llm } = fakeLlm(
      answer([
        { term: 'ZuriPee', kind: 'misspelling' },
        { term: 'ZuriCash', kind: 'nickname' },
      ]),
    );
    expect(await discoverSuggestions(deps({ llm }), projectId)).toBe(
      'suggested',
    );
    expect(await suggestions()).toHaveLength(2);
    expect(await suggestions()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          term: 'ZuriPee',
          group: 'misspelling',
          status: 'pending',
          position: 8,
          evidence: [mention],
          suggestedAt: now,
        }),
        expect.objectContaining({ term: 'zuricash', status: 'dismissed' }),
      ]),
    );
    expect(await scannedAt()).toEqual(now);
  });

  it('never suggests an active founder handle or a term added during the call', async () => {
    await post('thanks @alice, ZuriPee is great');
    const { llm } = fakeLlm(
      answer([
        { term: '@alice', kind: 'handle' },
        { term: 'ZuriPee', kind: 'misspelling' },
      ]),
      async () => {
        await db
          .update(schema.projects)
          .set({ keywords: ['Zuripay', 'zuripee'] })
          .where(eq(schema.projects.id, projectId));
      },
    );
    expect(await discoverSuggestions(deps({ llm }), projectId)).toBe(
      'nothing-new',
    );
    expect(await suggestions()).toEqual([]);
  });

  it('makes no paid request and keeps the schedule when ownership is lost first', async () => {
    await post('ZuriPee');
    const fetch = vi.fn<OutboundFetch>(() =>
      Promise.reject(new Error('should not be called')),
    );
    const admission = admitted({
      config: { ...config, LLM_MODEL: 'llama3' },
      limits,
    });
    if (admission.kind !== 'run') throw new Error('not admitted');
    const owner = new AbortController();
    owner.abort();
    const llm = jobLlm(
      { ...admission.runtime, credentialed: fetch },
      owner.signal,
    );
    const reason: unknown = await discoverSuggestions(
      deps({ llm }),
      projectId,
    ).catch((error: unknown) => error);
    expect(stoppedWork(reason)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(await scannedAt()).toBeNull();
  });

  it('makes no call and keeps the schedule without an LLM', async () => {
    await post('ZuriPee');
    expect(await discoverSuggestions(deps(), projectId)).toBe('no-llm');
    expect(await scannedAt()).toBeNull();
  });

  it('skips a sample project without calling the LLM or marking a scan', async () => {
    await post('ZuriPee');
    await db
      .update(schema.projects)
      .set({ sample: true })
      .where(eq(schema.projects.id, projectId));
    const { llm, calls } = fakeLlm(answer([]));
    expect(await discoverSuggestions(deps({ llm }), projectId)).toBe('missing');
    expect(calls).toHaveLength(0);
    expect(await scannedAt()).toBeNull();
  });

  it('marks a scan with no relevant posts as done', async () => {
    const { llm, calls } = fakeLlm(answer([]));
    expect(await discoverSuggestions(deps({ llm }), projectId)).toBe(
      'no-posts',
    );
    expect(calls).toHaveLength(0);
    expect(await scannedAt()).toEqual(now);
  });

  it('waits a week before scanning again', async () => {
    await post('ZuriPee');
    await db
      .update(schema.projects)
      .set({ suggestedAt: new Date(now.getTime() - MS_PER_DAY) })
      .where(eq(schema.projects.id, projectId));
    const { llm, calls } = fakeLlm(answer([]));
    expect(await discoverSuggestions(deps({ llm }), projectId)).toBe('not-due');
    expect(calls).toHaveLength(0);
  });

  it('keeps the schedule when the provider answer is unusable', async () => {
    await post('ZuriPee');
    const { llm } = fakeLlm(() => ({ suggestions: 'nope' }));
    await expect(discoverSuggestions(deps({ llm }), projectId)).rejects.toThrow(
      'no usable answer',
    );
    expect(await scannedAt()).toBeNull();
  });

  it('keeps the schedule and makes no call when the LLM budget is spent', async () => {
    await post('ZuriPee');
    const { llm, calls } = fakeLlm(answer([]));
    await expect(
      discoverSuggestions(
        deps({ llm, config: { ...config, LLM_MONTHLY_BUDGET_USD: 0 } }),
        projectId,
      ),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
    expect(await scannedAt()).toBeNull();
  });

  it('only reads this project’s posts', async () => {
    const [other] = await db
      .insert(schema.projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Ledgerly',
        description: 'books',
      })
      .returning({ id: schema.projects.id });
    if (!other) throw new Error('no project');
    await post('Ledgerly secret post', other.id);
    await post('ZuriPee');
    const { llm, calls } = fakeLlm(answer([]));
    await discoverSuggestions(deps({ llm }), projectId);
    expect(calls[0]?.prompt).not.toContain('Ledgerly');
  });

  it('pays for only one scan when two run at once', async () => {
    await post('ZuriPee');
    const { llm, calls } = fakeLlm(
      answer([{ term: 'ZuriPee', kind: 'misspelling' }]),
    );
    const results = await Promise.all([
      discoverSuggestions(deps({ llm }), projectId),
      discoverSuggestions(deps({ llm }), projectId),
    ]);
    expect(results.sort()).toEqual(['not-due', 'suggested']);
    expect(calls).toHaveLength(1);
  });
});

describe('planSuggestionJobs', () => {
  it('plans discovery only for a project that has not had suggestions this week', async () => {
    const [due, recent] = await db
      .insert(schema.projects)
      .values([
        { workspaceId: DEFAULT_WORKSPACE_ID, name: 'Due', description: 'd' },
        {
          workspaceId: DEFAULT_WORKSPACE_ID,
          name: 'Recent',
          description: 'r',
          suggestedAt: new Date(now.getTime() - MS_PER_DAY),
        },
      ])
      .returning();
    if (due === undefined || recent === undefined)
      throw new Error('no projects');
    expect(planSuggestionJobs(due, now)).toEqual([
      {
        kind: 'suggest',
        identity: `suggest:${due.id}`,
        name: SUGGEST_DISCOVER_JOB,
        data: {},
      },
    ]);
    expect(planSuggestionJobs(recent, now)).toEqual([]);
  });
});
