import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import tls from 'node:tls';

import {
  DEFAULT_WORKSPACE_ID,
  capRule,
  createBudgetGuard,
  createDb,
  createLogger,
  createPolicyFetch,
  createRedis,
  runMigrations,
  schema,
  type BudgetProvider,
  type Db,
  type OutboundFetch,
  type OutboundScope,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  deniedPolicyFetch,
  testConfig,
} from '@openlisten/core/testing';
import {
  createJevClassifier,
  createOpenAiProvider,
  type LlmProvider,
} from '@openlisten/llm';
import { createXAdapter, xConfigFromEnv } from '@openlisten/sources';
import { Queue } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { z } from 'zod';

import { classifyJob } from '../src/classify/classifyJob.ts';
import type { ClassifyDeps } from '../src/types.ts';

const LOOPBACK = '127.0.0.1';
const REDIRECT_STATUS = 307;
const JEV_PRICE_PER_MTOK = 0.042;
const JEV_CONCURRENCY = 5;
const LLM_PRICE_INPUT_PER_MTOK = 2;
const LLM_PRICE_OUTPUT_PER_MTOK = 10;
const INVALID_ATTEMPT_USD = 0.007;
const USD_DIGITS = 6;
const usage = { inputTokens: 1000, outputTokens: 500 };
const { config, limits } = testConfig({
  LLM_MONTHLY_BUDGET_USD: '5',
  X_MONTHLY_CAP_USD: '5',
  X_BEARER_TOKEN: 'invented-token',
});
const redis = createRedis(config.REDIS_URL);
const logger = createLogger({ name: 'test', level: 'silent' });
const listening = z.object({ port: z.number() });
const redirects = { port: 0, hits: 0 };
let redirectServer: Server;
let testDb: TestDatabase;
let db: Db;
let alertsQueue: Queue;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  alertsQueue = new Queue(`test-alerts-${randomUUID()}`, { connection: redis });
  redirectServer = createServer((request, response) => {
    redirects.hits += 1;
    response.writeHead(REDIRECT_STATUS, { location: '/elsewhere' }).end();
  });
  await new Promise<void>((done) => redirectServer.listen(0, LOOPBACK, done));
  redirects.port = listening.parse(redirectServer.address()).port;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await new Promise((done) => redirectServer.close(done));
  await alertsQueue.obliterate({ force: true });
  await alertsQueue.close();
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

function redirectingFetch(): OutboundFetch {
  const scope: OutboundScope = { kind: 'workspace', workspaceId: randomUUID() };
  const policy = createPolicyFetch({
    scope,
    purpose: 'credentialed',
    loadPolicy: () =>
      Promise.resolve({
        generation: 0,
        exceptions: [
          {
            scope,
            scheme: 'http',
            host: LOOPBACK,
            port: redirects.port,
            address: LOOPBACK,
          },
        ],
      }),
  });
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    return policy(
      new URL(url.pathname, `http://${LOOPBACK}:${String(redirects.port)}`),
      init,
    );
  };
}

async function newProject(): Promise<string> {
  const [project] = await db
    .insert(schema.projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Moniepoint',
      description: 'payments app',
    })
    .returning({ id: schema.projects.id });
  if (project === undefined) throw new Error('no project');
  return project.id;
}

async function ledger(projectId: string, provider: BudgetProvider) {
  const [row] = await db
    .select({
      spentUsd: schema.budgets.spentUsd,
      perQuery: schema.budgets.perQuery,
    })
    .from(schema.budgets)
    .where(
      and(
        eq(schema.budgets.projectId, projectId),
        eq(schema.budgets.provider, provider),
      ),
    );
  return {
    spentUsd: row?.spentUsd ?? 0,
    perQuery: row?.perQuery ?? {},
    reservations: (
      await db
        .select({ state: schema.budgetReservations.state })
        .from(schema.budgetReservations)
        .where(
          and(
            eq(schema.budgetReservations.projectId, projectId),
            eq(schema.budgetReservations.provider, provider),
          ),
        )
    ).map(({ state }) => state),
  };
}

const untouched = { spentUsd: 0, perQuery: {}, reservations: ['released'] };

async function searchX(projectId: string, fetch: OutboundFetch) {
  const xConfig = xConfigFromEnv(config, { projectId });
  if (xConfig === null) throw new Error('no X config');
  const error: unknown = await createXAdapter({ fetch, now: () => new Date() })
    .fetchSince({
      config: xConfig,
      cursor: null,
      keywords: ['moniepoint'],
      negativeKeywords: [],
      packs: [],
      signal: new AbortController().signal,
      budget: createBudgetGuard({
        logger,
        db,
        projectId,
        provider: 'x',
        cap: capRule('x', config, limits),
        warningPercent: config.BUDGET_WARNING_PERCENT,
        now: () => new Date(),
      }),
    })
    .catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(Error);
  return xConfig.maxResults * xConfig.pricePerPostRead;
}

async function insertMention(projectId: string): Promise<string> {
  const [row] = await db
    .insert(schema.mentions)
    .values({
      projectId,
      sourceType: 'x',
      externalId: randomUUID(),
      url: 'https://x.com/i/web/status/1',
      text: 'moniepoint debit me twice',
      createdAt: new Date(),
      contentHash: randomUUID(),
    })
    .returning({ id: schema.mentions.id });
  if (row === undefined) throw new Error('no mention');
  return row.id;
}

function openAi(fetch: OutboundFetch): LlmProvider {
  return createOpenAiProvider({
    kind: 'openai',
    apiKey: 'invented-key',
    model: 'invented-model',
    maxTokens: 100,
    timeoutMs: 1000,
    baseURL: 'https://openai.test/v1',
    fetch,
  });
}

function deps(
  llm: LlmProvider | null,
  jevFetch: OutboundFetch | null,
): ClassifyDeps {
  return {
    workspaceId: DEFAULT_WORKSPACE_ID,
    db,
    redis,
    alertsQueue,
    llm:
      llm === null
        ? null
        : {
            provider: llm,
            priceInputPerMtok: LLM_PRICE_INPUT_PER_MTOK,
            priceOutputPerMtok: LLM_PRICE_OUTPUT_PER_MTOK,
          },
    jev:
      jevFetch === null
        ? null
        : {
            classifier: createJevClassifier({
              apiKey: 'invented-key',
              model: 'jev-1.13.0',
              timeoutMs: 1000,
              minLabelConfidence: 0.5,
              fetch: jevFetch,
            }),
            pricePerMtok: JEV_PRICE_PER_MTOK,
            concurrency: JEV_CONCURRENCY,
          },
    packs: [],
    config,
    limits,
    logger,
    now: () => new Date(),
    signal: new AbortController().signal,
  };
}

async function classify(
  projectId: string,
  mentionIds: string[],
  classifyDeps: ClassifyDeps,
) {
  const batchId = randomUUID();
  await db
    .update(schema.mentions)
    .set({ classifyBatchId: batchId })
    .where(inArray(schema.mentions.id, mentionIds));
  await expect(
    classifyJob(
      classifyDeps,
      batchId,
      { projectId, mentionIds },
      {
        token: randomUUID(),
        final: true,
      },
    ),
  ).rejects.toThrow();
}

describe('a reservation whose request the policy refused before sending', () => {
  it('releases the X search reservation and opens no socket', async () => {
    const projectId = await newProject();
    const sockets = vi.spyOn(tls, 'connect');
    await searchX(projectId, deniedPolicyFetch('credentialed').fetch);
    expect(sockets).not.toHaveBeenCalled();
    expect(await ledger(projectId, 'x')).toEqual(untouched);
  });

  it('releases the LLM classification reservation and opens no socket', async () => {
    const projectId = await newProject();
    const sockets = vi.spyOn(tls, 'connect');
    await classify(
      projectId,
      [await insertMention(projectId)],
      deps(openAi(deniedPolicyFetch('credentialed').fetch), null),
    );
    expect(sockets).not.toHaveBeenCalled();
    expect(await ledger(projectId, 'llm')).toEqual(untouched);
  });

  it('releases the Jev reservation and opens no socket', async () => {
    const projectId = await newProject();
    const sockets = vi.spyOn(tls, 'connect');
    await classify(
      projectId,
      [await insertMention(projectId)],
      deps(null, deniedPolicyFetch('credentialed').fetch),
    );
    expect(sockets).not.toHaveBeenCalled();
    expect(await ledger(projectId, 'llm')).toEqual(untouched);
  });
});

describe('a reservation whose request may have been sent', () => {
  it('charges the X worst case for an ambiguous network failure', async () => {
    const projectId = await newProject();
    const worstCase = await searchX(projectId, () =>
      Promise.reject(new TypeError('fetch failed')),
    );
    expect((await ledger(projectId, 'x')).spentUsd).toBeCloseTo(
      worstCase,
      USD_DIGITS,
    );
  });

  it('charges the X worst case when a redirect is refused after a response', async () => {
    const projectId = await newProject();
    const before = redirects.hits;
    const worstCase = await searchX(projectId, redirectingFetch());
    expect(redirects.hits).toBe(before + 1);
    expect((await ledger(projectId, 'x')).spentUsd).toBeCloseTo(
      worstCase,
      USD_DIGITS,
    );
  });

  it('charges the LLM when a redirect is refused after a response', async () => {
    const projectId = await newProject();
    await classify(
      projectId,
      [await insertMention(projectId)],
      deps(openAi(redirectingFetch()), null),
    );
    expect((await ledger(projectId, 'llm')).spentUsd).toBeGreaterThan(0);
  });

  it('keeps an answered attempt charged when a later attempt is refused before sending', async () => {
    const projectId = await newProject();
    const refused = openAi(deniedPolicyFetch('credentialed').fetch);
    const calls = { count: 0 };
    const provider: LlmProvider = {
      model: refused.model,
      billedCallsPerRequest: 1,
      complete: (request) => {
        calls.count += 1;
        return calls.count === 1
          ? Promise.resolve({ status: 'invalid', usage })
          : refused.complete(request);
      },
    };
    await classify(
      projectId,
      [await insertMention(projectId)],
      deps(provider, null),
    );
    expect(calls.count).toBe(2);
    expect((await ledger(projectId, 'llm')).spentUsd).toBeCloseTo(
      INVALID_ATTEMPT_USD,
      USD_DIGITS,
    );
  });

  it('keeps two concurrent Jev calls apart, charging only the one that was sent', async () => {
    const single = await newProject();
    await classify(
      single,
      [await insertMention(single)],
      deps(null, redirectingFetch()),
    );
    const sentWorstCase = (await ledger(single, 'llm')).spentUsd;
    expect(sentWorstCase).toBeGreaterThan(0);

    const projectId = await newProject();
    const denied = deniedPolicyFetch('credentialed').fetch;
    const redirecting = redirectingFetch();
    const calls = { count: 0 };
    const alternating: OutboundFetch = (input, init) => {
      calls.count += 1;
      return calls.count === 1 ? denied(input, init) : redirecting(input, init);
    };
    await classify(
      projectId,
      [await insertMention(projectId), await insertMention(projectId)],
      deps(null, alternating),
    );
    expect(calls.count).toBe(2);
    expect((await ledger(projectId, 'llm')).spentUsd).toBeCloseTo(
      sentWorstCase,
      USD_DIGITS,
    );
  });
});
