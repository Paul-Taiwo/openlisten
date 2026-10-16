import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createLogger,
  createRedis,
  getSpend,
  capRule,
  OutboundRefusedError,
  runMigrations,
  schema,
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
import {
  addRoute,
  briefSchema,
  OutputRejectedError,
  type Brief,
  type EmailOptions,
} from '@openlisten/outputs';
import { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { briefPeriod } from '../src/briefs/briefPeriod.ts';
import { deliverBrief } from '../src/briefs/deliverBrief.ts';
import { dueBrief } from '../src/briefs/dueBrief.ts';
import { scheduleBriefChecks } from '../src/briefs/scheduleBriefChecks.ts';
import { scheduledInstant } from '../src/briefs/scheduledInstant.ts';
import { sendDailyBriefs as runBriefs } from '../src/briefs/sendDailyBriefs.ts';
import {
  BRIEF_PERIOD_HOURS,
  EMAIL_DESTINATION,
  MS_PER_DAY,
  MS_PER_HOUR,
} from '../src/constants.ts';
import type { BriefDeps, OutputClient } from '../src/types.ts';
import { admitted } from './fakes/admitted.ts';

const sendDailyBriefs = (deps: BriefDeps) =>
  runBriefs({
    db: deps.db,
    redis: deps.redis,
    outputs: deps.outputs,
    logger: deps.logger,
    now: deps.now,
    runtimeFor: () => Promise.resolve(admitted(deps)),
  });

const key = randomBytes(32).toString('base64');
const SECOND_RUN_WAIT_MS = 1000;
const now = new Date('2026-10-14T07:00:00Z');
const hoursAgo = (hours: number) =>
  new Date(now.getTime() - hours * MS_PER_HOUR);
const { config, limits } = testConfig(
  {
    LLM_MONTHLY_BUDGET_USD: '5',
    BRIEF_MIN_RELEVANCE: '50',
    BRIEF_TIME: '07:00',
    BRIEF_TIMEZONE: 'UTC',
    SMTP_HOST: 'smtp.example.com',
    BRIEF_FROM: 'brief@example.com',
    BRIEF_TO: 'team@example.com',
  },
  { ...testEnv(), ENCRYPTION_KEY: key },
);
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

const { mockWorkspaceFetch } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
}));

vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation(actual.workspaceFetch);
  return { ...actual, workspaceFetch: mockWorkspaceFetch };
});

function fakeOutputs(fail?: (destination: string) => Error | undefined) {
  const sent: Sent[] = [];
  const fetches: OutboundFetch[] = [];
  const emails: EmailOptions[] = [];
  const policies: unknown[] = [];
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
    sendBrief: (output, brief, options) => {
      fetches.push(options.fetch);
      return record(output.kind, brief);
    },
    sendBriefEmail: async (smtp, brief, options) => {
      emails.push(options);
      policies.push(await options.network.loadPolicy());
      return record(EMAIL_DESTINATION, brief);
    },
  };
  return { outputs, sent, emails, fetches, policies };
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
    limits,
    logger: createLogger({ name: 'test', level: 'silent' }),
    now: () => now,
    ...overrides,
  };
}

async function day() {
  await db.delete(schema.projects);
  const [project] = await db
    .insert(schema.projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'payments app',
    })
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
    await db.insert(schema.networkExceptions).values({
      scope: 'workspace',
      workspaceId: project.workspaceId,
      scheme: 'smtp',
      host: 'relay.invented',
      port: 2525,
      address: '10.0.0.25',
      smtpTls: 'starttls',
      label: 'Relay',
    });
    const [scope] = await db
      .update(schema.workspaces)
      .set({ networkPolicyRevision: 1 })
      .where(eq(schema.workspaces.id, project.workspaceId))
      .returning();
    expect(scope?.networkPolicyRevision).toBe(1);
    const { outputs, sent, emails, fetches, policies } = fakeOutputs();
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
    expect(emails).toHaveLength(1);
    expect(emails[0]?.network.scope).toEqual({
      kind: 'workspace',
      workspaceId: project.workspaceId,
    });
    expect(policies).toEqual([
      {
        generation: 1,
        exceptions: [
          {
            scope: { kind: 'workspace', workspaceId: project.workspaceId },
            scheme: 'smtp',
            host: 'relay.invented',
            port: 2525,
            address: '10.0.0.25',
            smtpTls: 'starttls',
          },
        ],
      },
    ]);
    const built = mockWorkspaceFetch.mock.calls.flatMap(
      ([, workspaceId, purpose], index) =>
        mockWorkspaceFetch.mock.results[index]?.value === fetches[0]
          ? [`${workspaceId}:${purpose}`]
          : [],
    );
    expect(built).toEqual([`${DEFAULT_WORKSPACE_ID}:delivery`]);
    await db.delete(schema.networkExceptions);
    const row = await storedBrief(project.id);
    if (row === undefined) throw new Error('brief not stored');
    const brief = briefSchema.parse(row.data);
    const missing = fakeOutputs();
    expect(
      await deliverBrief(
        deps(missing.outputs, { llm }),
        row.id,
        { ...brief, project: { ...brief.project, id: randomUUID() } },
        [EMAIL_DESTINATION],
      ),
    ).toMatchObject({ sent: 0 });
    expect(missing.emails).toHaveLength(0);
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

  it.each([
    {
      name: 'an unsent policy refusal releases',
      failure: new OutboundRefusedError('address', 'invented refusal', false),
      charged: false,
    },
    {
      name: 'a provider failure charges the worst case',
      failure: new Error('invented provider failure'),
      charged: true,
    },
  ])(
    'closes the brief reservation once: $name',
    async ({ failure, charged }) => {
      const { project, labelled } = await day();
      await labelled('complaint', 90, 1);
      const logger = createLogger({ name: 'test', level: 'silent' });
      const warn = vi.spyOn(logger, 'warn');
      const { outputs } = fakeOutputs();
      await sendDailyBriefs(
        deps(outputs, {
          logger,
          llm: {
            provider: {
              model: 'fake',
              billedCallsPerRequest: 1,
              complete: () => Promise.reject(failure),
            },
            priceInputPerMtok: 2,
            priceOutputPerMtok: 10,
          },
        }),
      );
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ err: failure }),
        'LLM brief unavailable; building the brief without it',
      );
      const { spentUsd } = await getSpend(
        db,
        project.id,
        'llm',
        now,
        capRule('llm', config, limits),
      );
      if (charged) expect(spentUsd).toBeGreaterThan(0);
      else expect(spentUsd).toBe(0);
    },
  );

  it('keeps the settlement error when the brief spend cannot be recorded', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const { llm, calls } = fakeLlm(() => ({
      overview: 'o',
      groups: [],
      actions: [],
    }));
    const logger = createLogger({ name: 'test', level: 'silent' });
    const warn = vi.spyOn(logger, 'warn');
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(
      deps(outputs, {
        logger,
        llm: {
          ...llm,
          provider: {
            ...llm.provider,
            complete: async (request) => {
              await db
                .delete(schema.budgets)
                .where(eq(schema.budgets.projectId, project.id));
              return llm.provider.complete(request);
            },
          },
        },
      }),
    );
    expect(calls).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        err: new Error('Budget row disappeared during a request'),
      }),
      'LLM brief unavailable; building the brief without it',
    );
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

describe('briefPeriod', () => {
  it('dates the brief in the configured time zone', () => {
    const late = new Date('2026-10-14T23:30:00Z');
    expect(briefPeriod(late, 'Africa/Lagos').date).toBe('2026-10-15');
    expect(briefPeriod(late, 'UTC').date).toBe('2026-10-14');
  });
});

describe('scheduledInstant', () => {
  it.each([
    ['2026-10-14', '08:00', 'UTC', '2026-10-14T08:00:00.000Z'],
    ['2026-10-14', '08:00', 'Africa/Lagos', '2026-10-14T07:00:00.000Z'],
    ['2026-10-15', '00:00', 'Pacific/Kiritimati', '2026-10-14T10:00:00.000Z'],
    ['2026-10-15', '23:59', 'Pacific/Pago_Pago', '2026-10-16T10:59:00.000Z'],
    ['2026-03-08', '02:30', 'America/New_York', '2026-03-08T07:00:00.000Z'],
    ['2026-11-01', '01:30', 'America/New_York', '2026-11-01T05:30:00.000Z'],
    ['2026-10-04', '02:15', 'Australia/Lord_Howe', '2026-10-03T15:30:00.000Z'],
    ['2026-04-05', '01:45', 'Australia/Lord_Howe', '2026-04-04T14:45:00.000Z'],
  ])('turns %s %s in %s into %s', (date, time, zone, instant) => {
    expect(scheduledInstant(date, time, zone).toISOString()).toBe(instant);
  });
});

describe('dueBrief', () => {
  const schedule = {
    time: '23:59',
    timezone: 'UTC',
    quietDay: 'send' as const,
  };

  it('keeps a late-night time that a check catches just after midnight', () => {
    expect(
      dueBrief(schedule, new Date('2026-10-15T00:00:00Z'), 15)?.toISOString(),
    ).toBe('2026-10-14T23:59:00.000Z');
  });

  it('builds nothing older than two checks back', () => {
    expect(
      dueBrief(
        { ...schedule, time: '08:00' },
        new Date('2026-10-15T07:00:00Z'),
        15,
      ),
    ).toBeNull();
  });
});

describe('per-project schedule', () => {
  async function setSchedule(
    projectId: string,
    time: string,
    timezone: string,
  ) {
    await db
      .update(schema.projects)
      .set({ briefTime: time, briefTimezone: timezone })
      .where(eq(schema.projects.id, projectId));
  }

  async function dates(projectId: string) {
    return (
      await db
        .select({ date: schema.briefs.date })
        .from(schema.briefs)
        .where(eq(schema.briefs.projectId, projectId))
    )
      .map((row) => row.date)
      .sort();
  }

  it('builds nothing before the project send time', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    await setSchedule(project.id, '07:30', 'UTC');
    const { outputs } = fakeOutputs();
    expect((await sendDailyBriefs(deps(outputs))).built).toBe(0);
    expect(await dates(project.id)).toEqual([]);
  });

  it('builds each project on its own time zone', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const [other] = await db
      .insert(schema.projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Ledgerly',
        description: 'books',
      })
      .returning();
    if (!other) throw new Error('no project');
    await setSchedule(project.id, '07:30', 'Africa/Lagos');
    await setSchedule(other.id, '07:30', 'UTC');
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(deps(outputs));
    expect(await dates(project.id)).toEqual(['2026-10-14']);
    expect(await dates(other.id)).toEqual([]);
  });

  it('does not build a second brief for a date after the schedule changes', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(deps(outputs));
    await setSchedule(project.id, '07:15', 'UTC');
    const later = new Date(now.getTime() + MS_PER_HOUR);
    await sendDailyBriefs(deps(outputs, { now: () => later }));
    expect(await dates(project.id)).toEqual(['2026-10-14']);
  });

  it('builds only the latest due brief after days of downtime', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const { outputs } = fakeOutputs();
    const back = new Date(now.getTime() + 3 * MS_PER_DAY + MS_PER_HOUR);
    await sendDailyBriefs(deps(outputs, { now: () => back }));
    expect(await dates(project.id)).toEqual(['2026-10-17']);
  });

  it('builds a 23:59 brief for its own date when the next check is after midnight', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    await setSchedule(project.id, '23:59', 'UTC');
    const { outputs, sent } = fakeOutputs();
    const before = new Date('2026-10-14T23:45:00Z');
    const after = new Date('2026-10-15T00:00:00Z');
    expect(
      (await sendDailyBriefs(deps(outputs, { now: () => before }))).built,
    ).toBe(0);
    expect(
      (await sendDailyBriefs(deps(outputs, { now: () => after }))).built,
    ).toBe(1);
    expect(await dates(project.id)).toEqual(['2026-10-14']);
    expect(sent[0]?.brief.date).toBe('2026-10-14');
  });

  it('still retries stored briefs when building a new one fails', async () => {
    const { labelled } = await day();
    await labelled('complaint', 90, 1);
    const broken = fakeOutputs(() => new Error('temporary outage'));
    await expect(sendDailyBriefs(deps(broken.outputs))).rejects.toThrow();
    const build = vi
      .spyOn(db, 'transaction')
      .mockRejectedValueOnce(new Error('build exploded'));
    const healthy = fakeOutputs();
    const nextDay = new Date(now.getTime() + MS_PER_DAY);
    await expect(
      sendDailyBriefs(deps(healthy.outputs, { now: () => nextDay })),
    ).rejects.toThrow('Brief build failed');
    expect(healthy.sent.map(({ brief }) => brief.date)).toEqual(['2026-10-14']);
    build.mockRestore();
  });
});

describe('scheduleBriefChecks', () => {
  it('replaces the old daily cron with a repeating check under the same id', async () => {
    const queue = new Queue(`briefs-test-${randomUUID()}`, {
      connection: { url: config.REDIS_URL },
    });
    try {
      await queue.upsertJobScheduler(
        'daily-briefs',
        { pattern: '0 8 * * *', tz: 'Africa/Lagos' },
        { name: 'daily-briefs' },
      );
      await scheduleBriefChecks(queue, config);
      const schedulers = await queue.getJobSchedulers();
      expect(schedulers).toHaveLength(1);
      expect(schedulers[0]).toMatchObject({
        key: 'daily-briefs',
        every: config.BRIEF_TICK_MINUTES * 60_000,
      });
      expect(schedulers[0]?.pattern).toBeUndefined();
      expect(schedulers[0]?.tz).toBeUndefined();
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
    }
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
