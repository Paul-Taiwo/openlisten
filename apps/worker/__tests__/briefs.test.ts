import { randomBytes, randomUUID } from 'node:crypto';

import {
  createDb,
  createLogger,
  createRedis,
  loadConfig,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import type { LlmOutcome, LlmProvider, LlmRequest } from '@openlisten/llm';
import {
  addRoute,
  briefSchema,
  OutputRejectedError,
  type Brief,
} from '@openlisten/outputs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { briefCron } from '../src/briefs/briefCron.ts';
import { briefPeriod } from '../src/briefs/briefPeriod.ts';
import { sendDailyBriefs } from '../src/briefs/sendDailyBriefs.ts';
import {
  BRIEF_PERIOD_HOURS,
  EMAIL_DESTINATION,
  MS_PER_HOUR,
} from '../src/constants.ts';
import type { BriefDeps, OutputClient } from '../src/types.ts';

const key = randomBytes(32).toString('base64');
const SECOND_RUN_WAIT_MS = 1000;
const now = new Date('2026-10-14T07:00:00Z');
const hoursAgo = (hours: number) =>
  new Date(now.getTime() - hours * MS_PER_HOUR);
const config = loadConfig({
  ...process.env,
  ENCRYPTION_KEY: key,
  LLM_MONTHLY_BUDGET_USD: '5',
  BRIEF_MIN_RELEVANCE: '50',
  SMTP_HOST: 'smtp.example.com',
  BRIEF_FROM: 'brief@example.com',
  BRIEF_TO: 'team@example.com',
});
const redis = createRedis(config.REDIS_URL);
const usage = { inputTokens: 1000, outputTokens: 500 };
let testDb: TestDatabase;
let db: Db;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

afterAll(async () => {
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

interface Sent {
  destination: string;
  brief: Brief;
}

function fakeOutputs(fail?: (destination: string) => Error | undefined) {
  const sent: Sent[] = [];
  const record = (destination: string, brief: Brief) => {
    const error = fail?.(destination);
    if (error !== undefined) return Promise.reject(error);
    sent.push({ destination, brief });
    return Promise.resolve();
  };
  const outputs: OutputClient = {
    sendDigest: () => Promise.reject(new Error('unexpected digest')),
    createLinearIssue: () => Promise.reject(new Error('unexpected issue')),
    sendSpikeAlert: () => Promise.reject(new Error('unexpected spike')),
    sendBrief: (output, brief) => record(output.kind, brief),
    sendBriefEmail: (smtp, brief) => record(EMAIL_DESTINATION, brief),
  };
  return { outputs, sent };
}

function fakeLlm(answer: (request: LlmRequest<unknown>) => unknown) {
  const calls: LlmRequest<unknown>[] = [];
  const provider: LlmProvider = {
    model: 'fake',
    billedCallsPerRequest: 1,
    complete: ((request: LlmRequest<unknown>): Promise<LlmOutcome<unknown>> => {
      calls.push(request);
      const parsed = request.schema.safeParse(answer(request));
      return Promise.resolve(
        parsed.success
          ? { status: 'ok', value: parsed.data, usage }
          : { status: 'invalid', usage },
      );
    }) as LlmProvider['complete'],
  };
  return {
    calls,
    llm: { provider, priceInputPerMtok: 2, priceOutputPerMtok: 10 },
  };
}

function deps(
  outputs: OutputClient,
  overrides: Partial<BriefDeps> = {},
): BriefDeps {
  return {
    db,
    redis,
    outputs,
    llm: null,
    config,
    logger: createLogger({ name: 'test', level: 'silent' }),
    now: () => now,
    ...overrides,
  };
}

async function day() {
  await db.delete(schema.projects);
  const [project] = await db
    .insert(schema.projects)
    .values({ name: 'Zuripay', description: 'payments app' })
    .returning();
  if (!project) throw new Error('no project');
  const insert = async (
    values: Partial<typeof schema.mentions.$inferInsert>,
  ) => {
    const [row] = await db
      .insert(schema.mentions)
      .values({
        projectId: project.id,
        sourceType: 'x',
        externalId: randomUUID(),
        url: `https://x.com/i/web/status/${randomUUID()}`,
        author: 'someone',
        text: 'zuripay post',
        createdAt: hoursAgo(1),
        contentHash: randomUUID(),
        ...values,
      })
      .returning({ id: schema.mentions.id });
    if (!row) throw new Error('no mention');
    return row.id;
  };
  const labelled = (label: string, relevance: number, hours: number) =>
    insert({
      label,
      parentLabel: label === 'lead' ? 'lead' : 'complaint',
      sentiment: 'negative',
      relevance,
      createdAt: hoursAgo(hours),
    });
  return { project, insert, labelled };
}

async function storedBrief(projectId: string) {
  const [row] = await db
    .select()
    .from(schema.briefs)
    .where(eq(schema.briefs.projectId, projectId));
  return row;
}

describe('daily brief', () => {
  it('briefs the relevant originals of the last 24h through the LLM', async () => {
    const { project, insert, labelled } = await day();
    const top = await labelled('complaint', 90, 2);
    const second = await labelled('complaint', 60, 1);
    const lead = await labelled('lead', 80, 3);
    await labelled('complaint', 20, 1);
    await insert({ duplicateOf: top });
    await insert({});
    await labelled('complaint', 95, 8 * 24);
    const { llm, calls } = fakeLlm((request) => ({
      overview: 'Complaints about double charges',
      groups: [{ label: 'complaint', summary: 'Charged twice' }],
      actions: [
        {
          ref: /ref="(m\d+)"[^>]*label="lead"/.exec(request.prompt)?.[1],
          reason: 'Hot lead',
        },
      ],
    }));
    const { outputs, sent } = fakeOutputs();
    await addRoute(db, key, {
      projectId: project.id,
      match: {},
      output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
    });
    await addRoute(db, key, {
      projectId: project.id,
      match: {},
      output: {
        kind: 'discord',
        webhookUrl: 'https://discord.com/api/webhooks/1/b',
      },
      briefs: false,
    });
    await addRoute(db, key, {
      projectId: project.id,
      match: {},
      output: { kind: 'linear', apiKey: 'k', teamId: 't' },
    });

    expect(await sendDailyBriefs(deps(outputs, { llm }))).toEqual({
      built: 1,
      sent: 2,
      failed: 0,
    });
    expect(calls).toHaveLength(1);
    expect(sent.map((item) => item.destination).sort()).toEqual([
      'email',
      'slack',
    ]);
    const brief = briefSchema.parse((await storedBrief(project.id))?.data);
    expect(brief).toMatchObject({
      date: '2026-10-14',
      mentionsSeen: 6,
      relevantCount: 3,
      overview: 'Complaints about double charges',
      quiet: false,
    });
    expect(brief.groups.map((group) => group.label)).toEqual([
      'complaint',
      'lead',
    ]);
    expect(brief.groups[0]?.mentions.map((mention) => mention.id)).toEqual([
      top,
      second,
    ]);
    expect(brief.actions.map((action) => action.mention.id)).toEqual([
      lead,
      top,
      second,
    ]);
  });

  it('does not rebuild or resend a brief already sent today', async () => {
    const { labelled } = await day();
    await labelled('complaint', 90, 2);
    const { llm, calls } = fakeLlm(() => ({
      overview: 'o',
      groups: [],
      actions: [],
    }));
    const { outputs, sent } = fakeOutputs();
    await sendDailyBriefs(deps(outputs, { llm }));
    expect(await sendDailyBriefs(deps(outputs, { llm }))).toEqual({
      built: 0,
      sent: 0,
      failed: 0,
    });
    expect(calls).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it('builds the brief in code without an LLM: top three by relevance then recency', async () => {
    const { project, labelled } = await day();
    const older = await labelled('complaint', 70, 5);
    const newer = await labelled('complaint', 70, 1);
    const best = await labelled('lead', 99, 9);
    await labelled('complaint', 55, 1);
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(deps(outputs));
    const brief = briefSchema.parse((await storedBrief(project.id))?.data);
    expect(brief.overview).toBeNull();
    expect(brief.actions.map((action) => action.mention.id)).toEqual([
      best,
      newer,
      older,
    ]);
    expect(brief.actions.every((action) => action.reason === null)).toBe(true);
  });

  it('falls back to the code-built brief when the LLM budget is spent', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const { llm, calls } = fakeLlm(() => ({
      overview: 'o',
      groups: [],
      actions: [],
    }));
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(
      deps(outputs, {
        llm,
        config: { ...config, LLM_MONTHLY_BUDGET_USD: 0 },
      }),
    );
    expect(calls).toHaveLength(0);
    expect((await storedBrief(project.id))?.data).toMatchObject({
      overview: null,
    });
  });

  it('skips a project whose setup is still a draft', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 10, 1);
    await db
      .update(schema.projects)
      .set({ draft: true })
      .where(eq(schema.projects.id, project.id));
    const { outputs, sent } = fakeOutputs();
    await sendDailyBriefs(deps(outputs));
    expect(sent).toHaveLength(0);
    expect(await storedBrief(project.id)).toBeUndefined();
  });

  it('sends a short quiet-day brief without calling the LLM', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 10, 1);
    const { llm, calls } = fakeLlm(() => ({}));
    const { outputs, sent } = fakeOutputs();
    await sendDailyBriefs(deps(outputs, { llm }));
    expect(calls).toHaveLength(0);
    expect(sent.map((item) => item.brief.quiet)).toEqual([true]);
    expect((await storedBrief(project.id))?.data).toMatchObject({
      quiet: true,
      mentionsSeen: 1,
      groups: [],
      actions: [],
    });
  });

  it('stores and sends nothing on a quiet day when BRIEF_QUIET_DAY is skip', async () => {
    const { project } = await day();
    const { outputs, sent } = fakeOutputs();
    expect(
      await sendDailyBriefs(
        deps(outputs, { config: { ...config, BRIEF_QUIET_DAY: 'skip' } }),
      ),
    ).toEqual({ built: 0, sent: 0, failed: 0 });
    expect(sent).toHaveLength(0);
    expect(await storedBrief(project.id)).toBeUndefined();
  });

  it('retries only the destinations that failed for a transient reason', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    await addRoute(db, key, {
      projectId: project.id,
      match: {},
      output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
    });
    const flaky = fakeOutputs((destination) =>
      destination === 'slack' ? new Error('socket hang up') : undefined,
    );
    await expect(sendDailyBriefs(deps(flaky.outputs))).rejects.toThrow();
    const healthy = fakeOutputs();
    await sendDailyBriefs(deps(healthy.outputs));
    expect(healthy.sent.map((item) => item.destination)).toEqual(['slack']);
  });

  it('briefs each mention once, including ones labelled after the last brief', async () => {
    const { project, labelled, insert } = await day();
    const first = await labelled('complaint', 90, 2);
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(deps(outputs));
    const late = await insert({ createdAt: hoursAgo(20) });
    await db
      .update(schema.mentions)
      .set({
        label: 'lead',
        parentLabel: 'lead',
        sentiment: 'positive',
        relevance: 80,
      })
      .where(eq(schema.mentions.id, late));
    const nextDay = new Date(now.getTime() + BRIEF_PERIOD_HOURS * MS_PER_HOUR);
    await sendDailyBriefs({ ...deps(outputs), now: () => nextDay });
    const [, second] = await db
      .select()
      .from(schema.briefs)
      .where(eq(schema.briefs.projectId, project.id))
      .orderBy(schema.briefs.date);
    const ids = briefSchema
      .parse(second?.data)
      .groups.flatMap((group) => group.mentions.map((mention) => mention.id));
    expect(ids).toEqual([late]);
    expect(ids).not.toContain(first);
  });

  it('tops the LLM actions up to three distinct mentions', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    await labelled('complaint', 80, 2);
    await labelled('lead', 70, 3);
    await labelled('lead', 60, 4);
    const { llm } = fakeLlm(() => ({
      overview: 'Busy day',
      groups: [],
      actions: [
        { ref: 'm4', reason: 'Follow up' },
        { ref: 'm4', reason: 'Again' },
        { ref: 'm9', reason: 'Unknown' },
      ],
    }));
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(deps(outputs, { llm }));
    const brief = briefSchema.parse((await storedBrief(project.id))?.data);
    const ids = brief.actions.map((action) => action.mention.id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    expect(brief.actions[0]?.reason).toBe('Follow up');
  });

  it('does not resend to a rejected destination when another one retries', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    await addRoute(db, key, {
      projectId: project.id,
      match: {},
      output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
    });
    const mixed = fakeOutputs((destination) =>
      destination === 'email'
        ? new OutputRejectedError(550, { cause: null })
        : new Error('socket hang up'),
    );
    await expect(sendDailyBriefs(deps(mixed.outputs))).rejects.toThrow();
    const healthy = fakeOutputs();
    await sendDailyBriefs(deps(healthy.outputs));
    expect(healthy.sent.map((item) => item.destination)).toEqual(['slack']);
  });

  it('does not throw for a rejected destination', async () => {
    const { labelled } = await day();
    await labelled('complaint', 90, 1);
    const rejecting = fakeOutputs(
      () => new OutputRejectedError(550, { cause: null }),
    );
    expect(await sendDailyBriefs(deps(rejecting.outputs))).toMatchObject({
      failed: 1,
    });
  });
});

describe('briefCron', () => {
  it('runs once a day at the configured hour and minute', () => {
    expect(briefCron('08:05')).toBe('5 8 * * *');
  });
});

describe('briefPeriod', () => {
  it('dates the brief in the configured time zone', () => {
    const late = new Date('2026-10-14T23:30:00Z');
    expect(briefPeriod(late, 'Africa/Lagos').date).toBe('2026-10-15');
    expect(briefPeriod(late, 'UTC').date).toBe('2026-10-14');
  });
});

describe('daily brief durability', () => {
  it('never sends an old brief to a route added after it was built', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const broken = fakeOutputs(() => new Error('temporary outage'));
    await expect(sendDailyBriefs(deps(broken.outputs))).rejects.toThrow();
    await addRoute(db, key, {
      projectId: project.id,
      match: {},
      output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
    });
    const healthy = fakeOutputs();
    await sendDailyBriefs(deps(healthy.outputs));
    expect(healthy.sent.map((item) => item.destination)).toEqual([
      EMAIL_DESTINATION,
    ]);
  });

  it('settles a route switched off after the build instead of retrying it', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const routeId = await addRoute(db, key, {
      projectId: project.id,
      match: {},
      output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
    });
    const flaky = fakeOutputs((destination) =>
      destination === 'slack' ? new Error('socket hang up') : undefined,
    );
    await expect(sendDailyBriefs(deps(flaky.outputs))).rejects.toThrow();
    await db
      .update(schema.routes)
      .set({ briefs: false })
      .where(eq(schema.routes.id, routeId));
    const healthy = fakeOutputs();
    expect(await sendDailyBriefs(deps(healthy.outputs))).toMatchObject({
      sent: 0,
      failed: 1,
    });
    expect((await storedBrief(project.id))?.rejectedTo).toEqual([routeId]);
    await sendDailyBriefs(deps(healthy.outputs));
    expect(healthy.sent).toHaveLength(0);
  });

  it('retries a prior-day destination after the date rolls over', async () => {
    const { labelled } = await day();
    await labelled('complaint', 90, 1);
    const broken = fakeOutputs(() => new Error('temporary outage'));
    await expect(sendDailyBriefs(deps(broken.outputs))).rejects.toThrow();
    const healthy = fakeOutputs();
    await sendDailyBriefs(
      deps(healthy.outputs, {
        now: () => new Date(now.getTime() + BRIEF_PERIOD_HOURS * MS_PER_HOUR),
        config: { ...config, BRIEF_QUIET_DAY: 'skip' },
      }),
    );
    expect(healthy.sent.map(({ brief }) => brief.date)).toContain('2026-10-14');
  });
  it('pays for only one LLM draft during concurrent builds', async () => {
    const { labelled } = await day();
    await labelled('complaint', 90, 1);
    const { llm } = fakeLlm(() => ({
      overview: 'Busy day',
      groups: [],
      actions: [],
    }));
    const inner = llm.provider;
    let paidCalls = 0;
    let firstEntered: () => void = () => undefined;
    let secondEntered: () => void = () => undefined;
    let release: () => void = () => undefined;
    const firstReady = new Promise<void>((resolve) => {
      firstEntered = resolve;
    });
    const secondReady = new Promise<void>((resolve) => {
      secondEntered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gated = {
      ...llm,
      provider: {
        ...inner,
        complete: (async (request: LlmRequest<unknown>) => {
          paidCalls += 1;
          if (paidCalls === 1) firstEntered();
          else secondEntered();
          await gate;
          return inner.complete(request);
        }) as LlmProvider['complete'],
      },
    };
    const { outputs } = fakeOutputs();
    const first = sendDailyBriefs(deps(outputs, { llm: gated }));
    await firstReady;
    const second = sendDailyBriefs(deps(outputs, { llm: gated }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      secondReady,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SECOND_RUN_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    release();
    await Promise.all([first, second]);
    expect(paidCalls).toBe(1);
  });
});
