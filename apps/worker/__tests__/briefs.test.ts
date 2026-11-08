import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createLogger,
  createRedis,
  getSpend,
  capRule,
  OutboundRefusedError,
  briefSchedule,
  runMigrations,
  schema,
  stoppedWork,
  type Db,
  type OutboundFetch,
  type TestDatabase,
  encryptBound,
  lockRoute,
  routeContext,
} from '@openlisten/core';
import {
  createTestDatabase,
  testConfig,
  testEnv,
} from '@openlisten/core/testing';
import type { LlmOutcome, LlmProvider, LlmRequest } from '@openlisten/llm';
import {
  connectedLinearTransport,
  refreshLinearGrant,
  addRoute,
  briefSchema,
  OutputRejectedError,
  WebhookGoneError,
  type Brief,
  type EmailOptions,
} from '@openlisten/outputs';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { briefPeriod } from '../src/briefs/briefPeriod.ts';
import { deliverBrief } from '../src/briefs/deliverBrief.ts';
import { dueBrief } from '../src/briefs/dueBrief.ts';
import { scheduledInstant } from '../src/briefs/scheduledInstant.ts';
import { planBriefJobs } from '../src/briefs/planBriefJobs.ts';
import { runBriefProject } from '../src/briefs/runBriefProject.ts';
import { lockProjectBrief } from '../src/locks/lockProjectBrief.ts';
import { projectsAfter } from '../src/project-jobs/projectsAfter.ts';
import { jobLlm } from '../src/runtime/jobLlm.ts';
import {
  BRIEF_BUILD_JOB,
  BRIEF_DELIVER_JOB,
  BRIEF_PERIOD_HOURS,
  EMAIL_DESTINATION,
  MS_PER_DAY,
  MS_PER_HOUR,
} from '../src/constants.ts';
import { briefBuildJobSchema } from '../src/schemas.ts';
import type { BriefDeps, OutputClient } from '../src/types.ts';
import { admitted } from './fakes/admitted.ts';

async function sendDailyBriefs(deps: BriefDeps) {
  const outcome = { built: 0, sent: 0, failed: 0 };
  let retry: unknown = null;
  for (const project of await projectsAfter(
    deps.db,
    DEFAULT_WORKSPACE_ID,
    null,
    Number.MAX_SAFE_INTEGER,
  )) {
    for (const request of await planBriefJobs(deps, project, deps.now())) {
      const period =
        request.name === BRIEF_BUILD_JOB
          ? briefBuildJobSchema.parse({
              ...request.data,
              projectId: project.id,
            }).period
          : null;
      const result = await runBriefProject(deps, project, period).catch(
        (error: unknown) => {
          retry ??= error;
          return null;
        },
      );
      if (result === null) continue;
      outcome.built += result.built;
      outcome.sent += result.sent;
      outcome.failed += result.failed;
      retry ??= result.retry;
    }
  }
  if (retry !== null) throw new Error('A brief will retry', { cause: retry });
  return outcome;
}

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

afterEach(() => {
  transports.tagged = false;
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

const { mockWorkspaceFetch, transports } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
  transports: { tagged: false },
}));

vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation((db, workspaceId, purpose) =>
    transports.tagged
      ? () => Promise.reject(new Error(`${workspaceId}:${purpose}`))
      : actual.workspaceFetch(db, workspaceId, purpose),
  );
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
    connectedLinearTransport,
    refreshLinearGrant,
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
    appUrl: 'https://openlisten.example.test',
    db,
    redis,
    outputs,
    llm: null,
    config,
    limits,
    logger: createLogger({ name: 'test', level: 'silent' }),
    now: () => now,
    signal: new AbortController().signal,
    onRequest: () => undefined,
    ...overrides,
  };
}

async function day() {
  await db.delete(schema.routes);
  await db.delete(schema.destinationConnections);
  await db.delete(schema.oauthApplications);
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
  await db
    .insert(schema.sources)
    .values({ projectId: project.id, type: 'hn', enabled: true });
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
        foundAt: values.createdAt ?? hoursAgo(1),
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
    transports.tagged = true;
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: {
          kind: 'discord',
          webhookUrl: 'https://discord.com/api/webhooks/1/b',
        },
        briefs: false,
      }),
    );
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: { kind: 'linear', apiKey: 'k', teamId: 't' },
      }),
    );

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
    transports.tagged = false;
    const [transport] = fetches;
    if (transport === undefined) throw new Error('no transport');
    const reason: unknown = await transport(
      'https://transport.invalid',
      {},
    ).catch((error: unknown) => error);
    expect(reason).toEqual(new Error(`${DEFAULT_WORKSPACE_ID}:delivery`));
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
        err: new Error('Budget row is missing'),
      }),
      'LLM brief unavailable; building the brief without it',
    );
    expect((await storedBrief(project.id))?.data).toMatchObject({
      overview: null,
    });
  });

  it.each([
    { name: 'a setup draft', draft: true, sample: false },
    { name: 'a sample project', draft: false, sample: true },
  ])('skips $name', async ({ draft, sample }) => {
    const { project, labelled } = await day();
    await labelled('complaint', 10, 1);
    await db
      .update(schema.projects)
      .set({ draft, sample })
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
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
    const flaky = fakeOutputs((destination) =>
      destination === 'slack' ? new Error('socket hang up') : undefined,
    );
    await expect(sendDailyBriefs(deps(flaky.outputs))).rejects.toThrow();
    const healthy = fakeOutputs();
    await sendDailyBriefs(deps(healthy.outputs));
    expect(healthy.sent.map((item) => item.destination)).toEqual(['slack']);
  });

  async function connectedSlack(projectId: string) {
    const [app] = await db
      .insert(schema.oauthApplications)
      .values({ provider: 'slack', generation: 1, enabled: true, secrets: 'x' })
      .returning({ id: schema.oauthApplications.id });
    const [connection] = await db
      .insert(schema.destinationConnections)
      .values({
        projectId,
        provider: 'slack',
        applicationId: app?.id ?? '',
        details: 'sealed',
      })
      .returning({ id: schema.destinationConnections.id });
    const routeId = await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/c' },
        connectionId: connection?.id,
      }),
    );
    return { appId: app?.id ?? '', routeId };
  }

  it('keeps a brief pending while its connected destination is paused, then sends it', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const { appId, routeId } = await connectedSlack(project.id);
    await db
      .update(schema.oauthApplications)
      .set({ enabled: false })
      .where(eq(schema.oauthApplications.id, appId));
    const paused = fakeOutputs();
    await expect(sendDailyBriefs(deps(paused.outputs))).rejects.toThrow();
    expect(paused.sent.map((item) => item.destination)).not.toContain('slack');
    const row = await storedBrief(project.id);
    expect(row?.sentTo).not.toContain(routeId);
    expect(row?.rejectedTo).not.toContain(routeId);
    await db
      .update(schema.oauthApplications)
      .set({ enabled: true })
      .where(eq(schema.oauthApplications.id, appId));
    const resumed = fakeOutputs();
    await sendDailyBriefs(deps(resumed.outputs));
    expect(resumed.sent.map((item) => item.destination)).toEqual(['slack']);
  });

  it('pauses a connected destination whose webhook is gone, keeps its brief pending and still sends elsewhere', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const { routeId } = await connectedSlack(project.id);
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: {
          kind: 'discord',
          webhookUrl: 'https://discord.com/api/webhooks/1/x',
        },
      }),
    );
    const gone = fakeOutputs((destination) =>
      destination === 'slack' ? new WebhookGoneError(404) : undefined,
    );
    await expect(sendDailyBriefs(deps(gone.outputs))).rejects.toThrow();
    expect(gone.sent.map((item) => item.destination)).toContain('discord');
    const [connection] = await db
      .select({ state: schema.destinationConnections.state })
      .from(schema.destinationConnections);
    expect(connection?.state).toBe('needs-reconnect');
    const row = await storedBrief(project.id);
    expect(row?.sentTo).not.toContain(routeId);
    expect(row?.rejectedTo).not.toContain(routeId);
    const again = fakeOutputs();
    await expect(sendDailyBriefs(deps(again.outputs))).rejects.toThrow();
    expect(again.sent.map((item) => item.destination)).not.toContain('slack');
  });

  it('still rejects a manual destination whose webhook is gone', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const routeId = await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/m' },
      }),
    );
    const gone = fakeOutputs((destination) =>
      destination === 'slack' ? new WebhookGoneError(404) : undefined,
    );
    await sendDailyBriefs(deps(gone.outputs));
    expect((await storedBrief(project.id))?.rejectedTo).toContain(routeId);
  });

  it('still sends when the destination is renamed while the brief waits for its lock', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const { routeId } = await connectedSlack(project.id);
    let renameNow: () => void = () => undefined;
    const rename = new Promise<void>((resolve) => {
      renameNow = resolve;
    });
    let locked: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = db.transaction(async (tx) => {
      await lockRoute(tx, routeId);
      locked();
      await rename;
      await tx
        .update(schema.routes)
        .set({
          name: 'Renamed',
          outputConfig: encryptBound(
            JSON.stringify({
              kind: 'slack',
              webhookUrl: 'https://hooks.slack.com/c',
            }),
            key,
            routeContext(DEFAULT_WORKSPACE_ID, routeId),
          ),
        })
        .where(eq(schema.routes.id, routeId));
    });
    await holding;
    const { outputs, sent } = fakeOutputs();
    const sending = sendDailyBriefs(deps(outputs));
    for (let tries = 0; tries < 100; tries += 1) {
      const [row] = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
      if ((row?.waiting ?? 0) > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    renameNow();
    await holder;
    await sending;
    expect(sent.map((item) => item.destination)).toContain('slack');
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

  it('covers what was fetched since the last brief, even an older post', async () => {
    const { project, insert } = await day();
    await insert({
      label: 'complaint',
      parentLabel: 'complaint',
      sentiment: 'negative',
      relevance: 90,
      createdAt: hoursAgo(5 * 24),
      foundAt: hoursAgo(1),
    });
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(deps(outputs));
    const brief = briefSchema.parse((await storedBrief(project.id))?.data);
    expect(brief.mentionsSeen).toBe(1);
    expect(brief.relevantCount).toBe(1);
  });

  it('covers a burst once: the top mentions in full, the rest counted, nothing carried to the next brief', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    await labelled('complaint', 80, 2);
    await labelled('complaint', 70, 3);
    await labelled('lead', 60, 4);
    const capped = { ...config, BRIEF_MAX_MENTIONS: 2 };
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(deps(outputs, { config: capped }));
    const brief = briefSchema.parse((await storedBrief(project.id))?.data);
    expect(
      brief.groups.flatMap((group) => group.mentions).map((m) => m.relevance),
    ).toEqual([90, 80]);
    expect(brief.relevantCount).toBe(4);
    expect(brief.overflow).toEqual([
      { label: 'complaint', count: 1 },
      { label: 'lead', count: 1 },
    ]);
    const unbriefed = await db
      .select({ id: schema.mentions.id })
      .from(schema.mentions)
      .where(
        and(
          eq(schema.mentions.projectId, project.id),
          isNull(schema.mentions.briefedAt),
          isNotNull(schema.mentions.label),
        ),
      );
    expect(unbriefed).toEqual([]);
  });

  it('leaves out mentions already marked handled', async () => {
    const { project, labelled } = await day();
    const handled = await labelled('complaint', 90, 1);
    await labelled('complaint', 80, 2);
    await db
      .update(schema.mentions)
      .set({ handled: true })
      .where(eq(schema.mentions.id, handled));
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(deps(outputs));
    const brief = briefSchema.parse((await storedBrief(project.id))?.data);
    const ids = brief.groups.flatMap((group) =>
      group.mentions.map((m) => m.id),
    );
    expect(ids).not.toContain(handled);
    expect(brief.relevantCount).toBe(1);
  });

  it('builds no brief for a project with every source off but still delivers one already built', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    await db
      .update(schema.sources)
      .set({ enabled: false })
      .where(eq(schema.sources.projectId, project.id));
    const { outputs, sent } = fakeOutputs();
    expect((await sendDailyBriefs(deps(outputs))).built).toBe(0);
    expect(sent).toEqual([]);
    await db.insert(schema.briefs).values({
      projectId: project.id,
      date: '2026-10-13',
      body: 'b',
      data: {},
      destinations: ['slack'],
    });
    const requests = await planBriefJobs(deps(outputs), project, now);
    expect(requests.map((request) => request.name)).toEqual([
      BRIEF_DELIVER_JOB,
    ]);
  });

  it('drops a build that was queued before every source was turned off', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const [request] = await planBriefJobs(
      deps(fakeOutputs().outputs),
      project,
      now,
    );
    if (request === undefined) throw new Error('no build planned');
    const { period } = briefBuildJobSchema.parse({
      ...request.data,
      projectId: project.id,
    });
    await db
      .update(schema.sources)
      .set({ enabled: false })
      .where(eq(schema.sources.projectId, project.id));
    const { outputs, sent } = fakeOutputs();
    const outcome = await runBriefProject(deps(outputs), project, period);
    expect(outcome.built).toBe(0);
    expect(sent).toEqual([]);
    expect(await storedBrief(project.id)).toBeUndefined();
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
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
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
      dueBrief(schedule, new Date('2026-10-15T00:00:00Z')).toISOString(),
    ).toBe('2026-10-14T23:59:00.000Z');
  });

  it('takes the latest scheduled time at or before now, never an older one', () => {
    const morning = { ...schedule, time: '08:00' };
    expect(
      dueBrief(morning, new Date('2026-10-15T07:00:00Z')).toISOString(),
    ).toBe('2026-10-14T08:00:00.000Z');
    expect(
      dueBrief(morning, new Date('2026-10-15T09:00:00Z')).toISOString(),
    ).toBe('2026-10-15T08:00:00.000Z');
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

  it('before the send time builds only the missing brief from yesterday', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    await setSchedule(project.id, '07:30', 'UTC');
    const { outputs } = fakeOutputs();
    expect((await sendDailyBriefs(deps(outputs))).built).toBe(1);
    expect(await dates(project.id)).toEqual(['2026-10-13']);
  });

  it('does not reach back for an older gap once the latest brief exists', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(deps(outputs));
    const later = new Date(now.getTime() + 2 * MS_PER_DAY);
    await sendDailyBriefs(deps(outputs, { now: () => later }));
    expect(await dates(project.id)).toEqual(['2026-10-14', '2026-10-16']);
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
    await db
      .insert(schema.sources)
      .values({ projectId: other.id, type: 'hn', enabled: true });
    await setSchedule(project.id, '07:30', 'Africa/Lagos');
    await setSchedule(other.id, '07:30', 'UTC');
    const { outputs } = fakeOutputs();
    await sendDailyBriefs(deps(outputs));
    expect(await dates(project.id)).toEqual(['2026-10-14']);
    expect(await dates(other.id)).toEqual(['2026-10-13']);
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
    await sendDailyBriefs(deps(outputs, { now: () => before }));
    expect(await dates(project.id)).toEqual(['2026-10-13']);
    expect(
      (await sendDailyBriefs(deps(outputs, { now: () => after }))).built,
    ).toBe(1);
    expect(await dates(project.id)).toEqual(['2026-10-13', '2026-10-14']);
    expect(sent.at(-1)?.brief.date).toBe('2026-10-14');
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
    ).rejects.toThrow();
    expect(healthy.sent.map(({ brief }) => brief.date)).toEqual(['2026-10-14']);
    build.mockRestore();
  });
});

describe('brief work stops with the workspace lease', () => {
  it('sends nothing more once ownership is lost after the first destination', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    for (const webhookUrl of [
      'https://hooks.slack.com/a',
      'https://hooks.slack.com/b',
    ])
      await db.transaction((tx) =>
        addRoute(tx, key, {
          projectId: project.id,
          match: {},
          output: { kind: 'slack', webhookUrl },
        }),
      );
    const down = fakeOutputs(() => new Error('temporary outage'));
    await expect(sendDailyBriefs(deps(down.outputs))).rejects.toThrow();
    const owner = new AbortController();
    const { outputs, sent } = fakeOutputs(() => {
      owner.abort();
      return undefined;
    });
    const outcome = await runBriefProject(
      deps(outputs, { signal: owner.signal }),
      project,
      null,
    );
    expect(sent).toHaveLength(1);
    expect(outcome).toMatchObject({ sent: 1, failed: 0, retry: null });
    const brief = await storedBrief(project.id);
    expect(brief?.sentTo).toHaveLength(1);
    expect(brief?.rejectedTo).toEqual([]);
  });

  it('makes no paid request when ownership is lost while waiting for the project lock', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const fetch = vi.fn<OutboundFetch>(() =>
      Promise.reject(new Error('should not be called')),
    );
    const admission = admitted({
      config: { ...config, LLM_MODEL: 'llama3' },
      limits,
    });
    if (admission.kind !== 'run') throw new Error('not admitted');
    const owner = new AbortController();
    const llm = jobLlm(
      { ...admission.runtime, credentialed: fetch },
      owner.signal,
    );
    const gate = { open: () => undefined, held: () => undefined };
    const hold = new Promise<undefined>((resolve) => {
      gate.open = () => {
        resolve(undefined);
      };
    });
    const locked = new Promise<undefined>((resolve) => {
      gate.held = () => {
        resolve(undefined);
      };
    });
    const holder = db.transaction(async (tx) => {
      await lockProjectBrief(tx, project.id);
      gate.held();
      await hold;
    });
    await locked;
    const schedule = briefSchedule(project, config);
    const run = runBriefProject(
      deps(fakeOutputs().outputs, { llm, signal: owner.signal }),
      project,
      briefPeriod(dueBrief(schedule, now), schedule.timezone),
    ).catch((error: unknown) => error);
    await vi.waitFor(async () => {
      const [waiting] = await db.execute<{ count: string }>(
        sql`select count(*)::text as count from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`,
      );
      expect(Number(waiting?.count)).toBeGreaterThanOrEqual(1);
    });
    owner.abort();
    gate.open();
    await holder;
    expect(stoppedWork(await run)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(await storedBrief(project.id)).toBeUndefined();
    expect(
      (
        await getSpend(
          db,
          project.id,
          'llm',
          now,
          capRule('llm', config, limits),
        )
      ).spentUsd,
    ).toBe(0);
  });
});

describe('daily brief durability', () => {
  it('never sends an old brief to a route added after it was built', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const broken = fakeOutputs(() => new Error('temporary outage'));
    await expect(sendDailyBriefs(deps(broken.outputs))).rejects.toThrow();
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
    const healthy = fakeOutputs();
    await sendDailyBriefs(deps(healthy.outputs));
    expect(healthy.sent.map((item) => item.destination)).toEqual([
      EMAIL_DESTINATION,
    ]);
  });

  it('settles a route switched off after the build instead of retrying it', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    const routeId = await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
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

describe('pile-ons in the daily brief', () => {
  const start = hoursAgo(24);
  const after = (date: Date, ms: number) => new Date(date.getTime() + ms);

  async function spike(
    projectId: string,
    detectedAt: Date,
    alert: unknown = {
      project: { id: projectId, name: 'Zuripay' },
      detectedAt,
      windowMinutes: 60,
      mentions: 12,
      authors: 9,
      weightedCount: 12,
      baselinePerWindow: 1,
      founderTags: 2,
      labelCounts: [],
      topPosts: [],
      surge: null,
    },
  ) {
    await db.insert(schema.spikes).values({
      projectId,
      detectedAt,
      cooldownUntil: after(detectedAt, MS_PER_HOUR),
      alert,
    });
  }

  it('carries the pile-ons detected after the last brief up to this one, even on a quiet day', async () => {
    const { project } = await day();
    const [other] = await db
      .insert(schema.projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Other',
        description: 'other app',
      })
      .returning();
    if (!other) throw new Error('no project');
    await db
      .insert(schema.sources)
      .values({ projectId: other.id, type: 'hn', enabled: true });
    await spike(project.id, start);
    await spike(project.id, after(start, 1));
    await spike(project.id, now);
    await spike(project.id, after(now, 1));
    await spike(other.id, hoursAgo(2));
    const logger = createLogger({ name: 'test', level: 'silent' });
    const error = vi.spyOn(logger, 'error');
    await spike(project.id, hoursAgo(3), { not: 'an alert' });
    await spike(project.id, hoursAgo(5), {
      project: { id: project.id, name: 'Zuripay' },
      detectedAt: hoursAgo(6),
      windowMinutes: 60,
      mentions: 12,
      authors: 9,
      weightedCount: 12,
      baselinePerWindow: 1,
      founderTags: 0,
      labelCounts: [],
      topPosts: [],
      surge: null,
    });
    await spike(project.id, hoursAgo(4), {
      project: { id: other.id, name: 'Other' },
      detectedAt: hoursAgo(4),
      windowMinutes: 60,
      mentions: 12,
      authors: 9,
      weightedCount: 12,
      baselinePerWindow: 1,
      founderTags: 0,
      labelCounts: [],
      topPosts: [],
      surge: null,
    });
    const { outputs, sent } = fakeOutputs();
    await sendDailyBriefs(deps(outputs, { logger }));
    const pileOns = [
      {
        detectedAt: after(start, 1),
        windowMinutes: 60,
        mentions: 12,
        authors: 9,
        founderTags: 2,
      },
      {
        detectedAt: now,
        windowMinutes: 60,
        mentions: 12,
        authors: 9,
        founderTags: 2,
      },
    ];
    expect(
      sent.map(({ brief }) => [brief.project.id, brief.quiet, brief.pileOns]),
    ).toEqual(
      expect.arrayContaining([
        [project.id, true, pileOns],
        [other.id, true, [{ ...pileOns[1], detectedAt: hoursAgo(2) }]],
      ]),
    );
    expect(error).toHaveBeenCalledTimes(3);
    expect(
      briefSchema.parse((await storedBrief(project.id))?.data).pileOns,
    ).toEqual(pileOns);
  });

  it('puts a pile-on detected exactly between two briefs in the earlier one only', async () => {
    const { project } = await day();
    await spike(project.id, start);
    const { outputs, sent } = fakeOutputs();
    await sendDailyBriefs(deps(outputs, { now: () => start }));
    await sendDailyBriefs(deps(outputs));
    expect(sent.map(({ brief }) => brief.pileOns.length)).toEqual([1, 0]);
  });

  it('still sends a pile-on on a quiet day when quiet days are skipped', async () => {
    const { project } = await day();
    await spike(project.id, hoursAgo(2));
    const { outputs, sent } = fakeOutputs();
    await sendDailyBriefs(
      deps(outputs, { config: { ...config, BRIEF_QUIET_DAY: 'skip' } }),
    );
    expect(
      sent.map(({ brief }) => [brief.quiet, brief.pileOns.length]),
    ).toEqual([[true, 1]]);
  });

  it('keeps the stored pile-ons when the brief is resent later', async () => {
    const { project, labelled } = await day();
    await labelled('complaint', 90, 1);
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
    await spike(project.id, hoursAgo(2));
    const flaky = fakeOutputs((destination) =>
      destination === 'slack' ? new Error('socket hang up') : undefined,
    );
    await expect(sendDailyBriefs(deps(flaky.outputs))).rejects.toThrow();
    await spike(project.id, hoursAgo(1));
    await db
      .delete(schema.spikes)
      .where(eq(schema.spikes.detectedAt, hoursAgo(2)));
    const healthy = fakeOutputs();
    await sendDailyBriefs(deps(healthy.outputs));
    expect(
      healthy.sent.map(({ brief }) => brief.pileOns.map((p) => p.detectedAt)),
    ).toEqual([[hoursAgo(2)]]);
  });

  it('reads a brief stored before pile-ons existed', async () => {
    const { project } = await day();
    await sendDailyBriefs(deps(fakeOutputs().outputs));
    const { pileOns, ...stored } = briefSchema.parse(
      (await storedBrief(project.id))?.data,
    );
    expect(pileOns).toEqual([]);
    expect(briefSchema.parse(stored).pileOns).toEqual([]);
  });
});
