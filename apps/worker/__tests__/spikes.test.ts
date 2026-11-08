import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  budgetMonth,
  createDb,
  createLogger,
  loadPacks,
  runMigrations,
  schema,
  type Db,
  type OutboundFetch,
  type TestDatabase,
  lockRoute,
} from '@openlisten/core';
import {
  createTestDatabase,
  testConfig,
  testEnv,
} from '@openlisten/core/testing';
import {
  connectedLinearTransport,
  refreshLinearGrant,
  addRoute,
  spikeAlertSchema,
  WebhookGoneError,
  type SpikeAlert,
} from '@openlisten/outputs';
import { eq, sql } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { MS_PER_HOUR, MS_PER_MINUTE } from '../src/constants.ts';
import { runSpikeProject } from '../src/spikes/runSpikeProject.ts';
import type { OutputClient, SpikeDeps } from '../src/types.ts';

async function checkSpikes(deps: SpikeDeps) {
  const outcome = { detected: 0, sent: 0, failed: 0 };
  let retry: Error | null = null;
  for (const project of await deps.db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.draft, false))) {
    const result = await runSpikeProject(deps, project, deps.now());
    outcome.detected += result.detected;
    outcome.sent += result.sent;
    outcome.failed += result.failed;
    retry ??= result.retry;
  }
  if (retry !== null) throw retry;
  return outcome;
}

const key = randomBytes(32).toString('base64');
const now = new Date('2026-10-14T12:00:00Z');
const JOB_BUDGET_MS = 60_000;
const SLOW_SEND_MS = 25_000;
const SENDS_WITHIN_BUDGET = 3;
const SLOW_ROUTES = 5;
const minutesAgo = (minutes: number) =>
  new Date(now.getTime() - minutes * MS_PER_MINUTE);
const { config, limits } = testConfig(
  {
    SPIKE_WINDOW_MINUTES: '60',
    SPIKE_MIN_MENTIONS: '5',
    SPIKE_MIN_AUTHORS: '3',
    SPIKE_BASELINE_MULTIPLIER: '3',
    SPIKE_BASELINE_DAYS: '1',
    SPIKE_CEO_TAG_WEIGHT: '3',
    SPIKE_SURGE_HOURS: '3',
    X_MONTHLY_CAP_USD: '10',
    X_SURGE_POLL_INTERVAL_MINUTES: '5',
  },
  { ...testEnv(), ENCRYPTION_KEY: key },
);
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
  await db.$client.end();
  await testDb.drop();
});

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

function fakeOutputs(fail?: () => Error | undefined) {
  const alerts: SpikeAlert[] = [];
  const fetches: OutboundFetch[] = [];
  const outputs: OutputClient = {
    sendDigest: () => Promise.resolve(),
    createLinearIssue: () =>
      Promise.resolve({ created: true, issueUrl: 'https://linear.app/x' }),
    sendSpikeAlert: (output, alert, options) => {
      fetches.push(options.fetch);
      const error = fail?.();
      if (error !== undefined) return Promise.reject(error);
      alerts.push(alert);
      return Promise.resolve();
    },
    sendBrief: () => Promise.reject(new Error('unexpected brief')),
    sendBriefEmail: () => Promise.reject(new Error('unexpected brief')),
    connectedLinearTransport,
    refreshLinearGrant,
  };
  return { outputs, alerts, fetches };
}

function deps(outputs: OutputClient): SpikeDeps {
  return {
    db,
    outputs,
    packs: [],
    config,
    limits,
    logger: createLogger({ name: 'test', level: 'silent' }),
    now: () => now,
    signal: new AbortController().signal,
    onRequest: () => undefined,
    classifying: true,
  };
}

async function project(founderHandles: string[] = [], packs: string[] = []) {
  await db.delete(schema.routes);
  await db.delete(schema.destinationConnections);
  await db.delete(schema.oauthApplications);
  await db.delete(schema.projects);
  const [row] = await db
    .insert(schema.projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'payments app',
      founderHandles,
      packs,
    })
    .returning();
  if (!row) throw new Error('no project');
  const mentions = async (
    count: number,
    at: (index: number) => Date,
    values: Partial<typeof schema.mentions.$inferInsert> = {},
  ) => {
    const rows = Array.from({ length: count }, (value, index) => ({
      projectId: row.id,
      sourceType: 'x',
      externalId: randomUUID(),
      url: `https://x.com/i/web/status/${randomUUID()}`,
      text: 'zuripay is down',
      author: `user${String(index)}`,
      createdAt: at(index),
      contentHash: randomUUID(),
      label: 'complaint',
      relevance: 80,
      classifiedAt: now,
      ...values,
    }));
    const saved = await db
      .insert(schema.mentions)
      .values(rows)
      .returning({ id: schema.mentions.id });
    return saved.map((mention) => mention.id);
  };
  const xSource = async () => {
    const [source] = await db
      .insert(schema.sources)
      .values({ projectId: row.id, type: 'x', pollIntervalMinutes: 30 })
      .returning();
    if (!source) throw new Error('no source');
    return source.id;
  };
  return { id: row.id, mentions, xSource };
}

const steadyBaseline = (perHour: number) => (index: number) =>
  minutesAgo(61 + Math.floor((index * 60) / perHour));

describe('spike detection', () => {
  it('ignores other, low relevance, unclassified and duplicate mentions', async () => {
    const zuripay = await project();
    const at = (index: number) => minutesAgo(index * 2);
    await zuripay.mentions(20, at, { label: 'other' });
    await zuripay.mentions(20, at, { relevance: 10 });
    await zuripay.mentions(20, at, {
      label: null,
      relevance: null,
      classifiedAt: null,
    });
    const [original] = await zuripay.mentions(1, at);
    await zuripay.mentions(20, at, { duplicateOf: original });
    const { outputs } = fakeOutputs();
    expect(await checkSpikes(deps(outputs))).toMatchObject({ detected: 0 });
  });

  it('weights labels, with pack labels using their parent weight', async () => {
    const zuripay = await project();
    const at = (index: number) => minutesAgo(index * 2);
    await zuripay.mentions(6, at, { label: 'question' });
    await zuripay.mentions(2, at, {
      label: 'double_debit',
      parentLabel: 'complaint',
    });
    const { outputs } = fakeOutputs();
    expect(await checkSpikes(deps(outputs))).toMatchObject({ detected: 1 });
    const [spike] = await db
      .select()
      .from(schema.spikes)
      .where(eq(schema.spikes.projectId, zuripay.id));
    expect(spike?.alert).toMatchObject({ mentions: 8, weightedCount: 5 });
  });

  it('never fires without a classifier', async () => {
    const zuripay = await project();
    await zuripay.mentions(20, (index) => minutesAgo(index * 2));
    const { outputs } = fakeOutputs();
    expect(
      await checkSpikes({ ...deps(outputs), classifying: false }),
    ).toMatchObject({ detected: 0 });
  });

  it('stays quiet below min_mentions', async () => {
    const zuripay = await project();
    await zuripay.mentions(4, (index) => minutesAgo(index * 5));
    const { outputs, alerts } = fakeOutputs();
    expect(await checkSpikes(deps(outputs))).toMatchObject({ detected: 0 });
    expect(alerts).toHaveLength(0);
  });

  it('stays quiet when the window is within baseline_multiplier of normal', async () => {
    const zuripay = await project();
    await zuripay.mentions(240, steadyBaseline(10));
    await zuripay.mentions(20, (index) => minutesAgo(index * 2));
    const { outputs } = fakeOutputs();
    expect(await checkSpikes(deps(outputs))).toMatchObject({ detected: 0 });
  });

  it('counts founder tags ceo_tag_weight times', async () => {
    const zuripay = await project(['ZuriCEO']);
    await zuripay.mentions(2, (index) => minutesAgo(index * 5), {
      text: 'refund me now @zuriceo',
    });
    await zuripay.mentions(1, () => minutesAgo(20), { author: 'third' });
    const { outputs, alerts } = fakeOutputs();
    expect(await checkSpikes(deps(outputs))).toMatchObject({ detected: 1 });
    const [spike] = await db
      .select()
      .from(schema.spikes)
      .where(eq(schema.spikes.projectId, zuripay.id));
    expect(spike?.alert).toMatchObject({
      mentions: 3,
      authors: 3,
      weightedCount: 7,
      founderTags: 2,
    });
    expect(alerts).toHaveLength(0);
  });

  it('alerts every chat route once with label counts and original top posts, then cools down', async () => {
    const zuripay = await project();
    const [original] = await zuripay.mentions(1, () => minutesAgo(1), {
      label: 'complaint',
      parentLabel: 'complaint',
      relevance: 90,
    });
    await zuripay.mentions(2, (index) => minutesAgo(index + 2), {
      label: 'complaint',
      parentLabel: 'complaint',
      relevance: 90,
      duplicateOf: original,
    });
    await zuripay.mentions(2, (index) => minutesAgo(index + 5));
    await zuripay.mentions(2, (index) => minutesAgo(index + 8), {
      label: 'bug',
      author: 'bug-reporter',
    });
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: { label: 'praise' },
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: { kind: 'linear', apiKey: 'k', teamId: 't' },
      }),
    );
    const { outputs, alerts, fetches } = fakeOutputs();
    transports.tagged = true;
    expect(await checkSpikes(deps(outputs))).toEqual({
      detected: 1,
      sent: 1,
      failed: 0,
    });
    expect(alerts).toHaveLength(1);
    transports.tagged = false;
    const [transport] = fetches;
    if (transport === undefined) throw new Error('no transport');
    const reason: unknown = await transport(
      'https://transport.invalid',
      {},
    ).catch((error: unknown) => error);
    expect(reason).toEqual(new Error(`${DEFAULT_WORKSPACE_ID}:delivery`));
    expect(alerts[0]).toMatchObject({
      mentions: 5,
      labelCounts: [
        { label: 'complaint', count: 3 },
        { label: 'bug', count: 2 },
      ],
      surge: null,
    });
    expect(alerts[0]?.topPosts).toHaveLength(5);
    expect(alerts[0]?.topPosts[0]).toMatchObject({ relevance: 90 });
    await zuripay.mentions(10, (index) => minutesAgo(index));
    expect(await checkSpikes(deps(outputs))).toEqual({
      detected: 0,
      sent: 0,
      failed: 0,
    });
    expect(alerts).toHaveLength(1);
  });

  it('retries a spike alert that failed for a transient reason', async () => {
    const zuripay = await project();
    await zuripay.mentions(6, (index) => minutesAgo(index));
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
    const flaky = fakeOutputs(() => new Error('socket hang up'));
    await expect(checkSpikes(deps(flaky.outputs))).rejects.toThrow();
    const healthy = fakeOutputs();
    expect(await checkSpikes(deps(healthy.outputs))).toMatchObject({
      detected: 0,
      sent: 1,
    });
  });

  it('records the send before a spike deleted during it is removed', async () => {
    const zuripay = await project();
    await zuripay.mentions(6, (index) => minutesAgo(index));
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
    await expect(
      checkSpikes(deps(fakeOutputs(() => new Error('outage')).outputs)),
    ).rejects.toThrow();
    const [spike] = await db
      .select({ id: schema.spikes.id })
      .from(schema.spikes)
      .where(eq(schema.spikes.projectId, zuripay.id));
    if (spike === undefined) throw new Error('No spike');
    let removing: Promise<unknown> = Promise.resolve();
    const healthy = fakeOutputs();
    const { outputs } = fakeOutputs();
    outputs.sendSpikeAlert = async (output, alert, options) => {
      removing = db
        .delete(schema.spikes)
        .where(eq(schema.spikes.id, spike.id))
        .execute();
      for (let tries = 0; tries < 50; tries += 1) {
        const [row] = await db.execute<{ waiting: number }>(
          sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        );
        if ((row?.waiting ?? 0) > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return healthy.outputs.sendSpikeAlert(output, alert, options);
    };

    expect(await checkSpikes(deps(outputs))).toMatchObject({ sent: 1 });
    await removing;
    expect(healthy.alerts).toHaveLength(1);
    expect(
      await db
        .select({ id: schema.spikeDeliveries.id })
        .from(schema.spikeDeliveries)
        .where(eq(schema.spikeDeliveries.spikeId, spike.id)),
    ).toEqual([]);
  });
});

describe('spike delivery admission', () => {
  it('sends nothing and keeps the delivery pending when the connection pauses while the send waits', async () => {
    const zuripay = await project();
    await zuripay.mentions(6, (index) => minutesAgo(index));
    const [app] = await db
      .insert(schema.oauthApplications)
      .values({ provider: 'slack', generation: 1, enabled: true, secrets: 'x' })
      .returning({ id: schema.oauthApplications.id });
    const [connection] = await db
      .insert(schema.destinationConnections)
      .values({
        projectId: zuripay.id,
        provider: 'slack',
        applicationId: app?.id ?? '',
        details: 'sealed',
      })
      .returning({ id: schema.destinationConnections.id });
    const routeId = await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
        connectionId: connection?.id,
      }),
    );
    const flaky = fakeOutputs(() => new Error('socket hang up'));
    await expect(checkSpikes(deps(flaky.outputs))).rejects.toThrow();
    let pauseNow: () => void = () => undefined;
    const pause = new Promise<void>((resolve) => {
      pauseNow = resolve;
    });
    let locked: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = db.transaction(async (tx) => {
      await lockRoute(tx, routeId);
      locked();
      await pause;
      await tx
        .update(schema.oauthApplications)
        .set({ enabled: false })
        .where(eq(schema.oauthApplications.id, app?.id ?? ''));
    });
    await holding;
    const { outputs, alerts } = fakeOutputs();
    const checking = checkSpikes(deps(outputs));
    for (let tries = 0; tries < 100; tries += 1) {
      const [row] = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
      if ((row?.waiting ?? 0) > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    pauseNow();
    await holder;
    await checking;
    expect(alerts).toEqual([]);
    const [delivery] = await db
      .select({ status: schema.spikeDeliveries.status })
      .from(schema.spikeDeliveries)
      .where(eq(schema.spikeDeliveries.routeId, routeId));
    expect(delivery?.status).not.toBe('sent');
    expect(delivery?.status).not.toBe('failed');
  });
});

describe('spike delivery health', () => {
  function kinded(goneKind: string) {
    const sent: string[] = [];
    const base = fakeOutputs();
    const outputs: OutputClient = {
      ...base.outputs,
      sendSpikeAlert: (output) => {
        if (output.kind === goneKind)
          return Promise.reject(new WebhookGoneError(404));
        sent.push(output.kind);
        return Promise.resolve();
      },
    };
    return { outputs, sent };
  }

  async function statusOf(routeId: string) {
    const [delivery] = await db
      .select({ status: schema.spikeDeliveries.status })
      .from(schema.spikeDeliveries)
      .where(eq(schema.spikeDeliveries.routeId, routeId));
    return delivery?.status;
  }

  it('pauses a connected destination whose webhook is gone, keeps its spike pending and still alerts elsewhere', async () => {
    const zuripay = await project();
    await zuripay.mentions(6, (index) => minutesAgo(index));
    const [app] = await db
      .insert(schema.oauthApplications)
      .values({ provider: 'slack', generation: 1, enabled: true, secrets: 'x' })
      .returning({ id: schema.oauthApplications.id });
    const [connection] = await db
      .insert(schema.destinationConnections)
      .values({
        projectId: zuripay.id,
        provider: 'slack',
        applicationId: app?.id ?? '',
        details: 'sealed',
      })
      .returning({ id: schema.destinationConnections.id });
    const connected = await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
        connectionId: connection?.id,
      }),
    );
    const healthy = await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: {
          kind: 'discord',
          webhookUrl: 'https://discord.com/api/webhooks/1/x',
        },
      }),
    );
    const first = kinded('slack');
    await checkSpikes(deps(first.outputs));
    expect(first.sent).toEqual(['discord']);
    expect(await statusOf(healthy)).toBe('sent');
    const pending = await statusOf(connected);
    expect(pending === 'sent' || pending === 'failed').toBe(false);
    const [state] = await db
      .select({ state: schema.destinationConnections.state })
      .from(schema.destinationConnections);
    expect(state?.state).toBe('needs-reconnect');
    const second = kinded('none');
    await checkSpikes(deps(second.outputs));
    expect(second.sent).toEqual([]);
  });

  it('still fails a manual destination whose webhook is gone', async () => {
    const zuripay = await project();
    await zuripay.mentions(6, (index) => minutesAgo(index));
    const manual = await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/m' },
      }),
    );
    await checkSpikes(deps(kinded('slack').outputs));
    expect(await statusOf(manual)).toBe('failed');
  });
});

describe('spike edges', () => {
  it('needs posts from SPIKE_MIN_AUTHORS different authors', async () => {
    const zuripay = await project(['ZuriCEO']);
    await zuripay.mentions(20, (index) => minutesAgo(index), {
      author: 'one_account',
      text: 'refund me @zuriceo',
    });
    const { outputs } = fakeOutputs();
    expect(await checkSpikes(deps(outputs))).toMatchObject({ detected: 0 });
  });

  it('counts posts on the window edge in the baseline', async () => {
    const zuripay = await project();
    await zuripay.mentions(120, () => minutesAgo(60));
    await zuripay.mentions(6, (index) => minutesAgo(index));
    expect(await checkSpikes(deps(fakeOutputs().outputs))).toMatchObject({
      detected: 0,
    });
  });

  it('delivers a spike whose send failed even after its cooldown ends', async () => {
    const zuripay = await project();
    await zuripay.mentions(6, (index) => minutesAgo(index));
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
    await expect(
      checkSpikes(deps(fakeOutputs(() => new Error('outage')).outputs)),
    ).rejects.toThrow();
    const healthy = fakeOutputs();
    const later = new Date(now.getTime() + 4 * MS_PER_HOUR);
    await checkSpikes({ ...deps(healthy.outputs), now: () => later });
    expect(healthy.alerts).toHaveLength(1);
  });

  it('keeps checking other projects when one project fails', async () => {
    const healthyProject = await project();
    await healthyProject.mentions(6, (index) => minutesAgo(index));
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: healthyProject.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
    await db.insert(schema.projects).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Broken',
      description: 'd',
      founderHandles: ['not a handle!'],
    });
    const { outputs, alerts } = fakeOutputs();
    await expect(checkSpikes(deps(outputs))).rejects.toThrow();
    expect(alerts.map((alert) => alert.project.id)).toEqual([
      healthyProject.id,
    ]);
  });

  it('marks a delivery failed when its stored alert is unreadable', async () => {
    const zuripay = await project();
    const routeId = await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/b' },
      }),
    );
    const [spike] = await db
      .insert(schema.spikes)
      .values({
        projectId: zuripay.id,
        detectedAt: now,
        cooldownUntil: new Date(now.getTime() + MS_PER_HOUR),
        alert: { not: 'an alert' },
      })
      .returning();
    if (!spike) throw new Error('no spike');
    await db.insert(schema.spikeDeliveries).values({
      spikeId: spike.id,
      routeId,
      status: 'pending',
      attempts: 0,
      updatedAt: now,
    });
    const { outputs, alerts } = fakeOutputs();
    expect(await checkSpikes(deps(outputs))).toMatchObject({ failed: 1 });
    expect(alerts).toHaveLength(0);
    const [delivery] = await db
      .select()
      .from(schema.spikeDeliveries)
      .where(eq(schema.spikeDeliveries.spikeId, spike.id));
    expect(delivery?.status).toBe('failed');
  });

  it('never counts posts without an author as authors', async () => {
    const zuripay = await project();
    await zuripay.mentions(20, (index) => minutesAgo(index), { author: null });
    await zuripay.mentions(2, (index) => minutesAgo(index));
    expect(await checkSpikes(deps(fakeOutputs().outputs))).toMatchObject({
      detected: 0,
    });
  });

  it('ignores an installed pack the project did not choose', async () => {
    const [ng] = await loadPacks(['ng']);
    if (ng === undefined) throw new Error('no ng pack');
    const zuripay = await project();
    await zuripay.mentions(2, (index) => minutesAgo(index));
    await zuripay.mentions(1, () => minutesAgo(30), { author: 'third' });
    const { outputs } = fakeOutputs();
    expect(
      await checkSpikes({
        ...deps(outputs),
        packs: [
          {
            ...ng,
            spike_alerts: {
              ...ng.spike_alerts,
              min_mentions: 3,
              baseline_days: 1,
            },
          },
        ],
      }),
    ).toMatchObject({ detected: 0 });
  });

  it('takes thresholds from the first pack and founders from every pack', async () => {
    const [ng] = await loadPacks(['ng']);
    if (ng === undefined) throw new Error('no ng pack');
    const pack = {
      ...ng,
      spike_alerts: {
        window_minutes: 60,
        min_mentions: 7,
        baseline_multiplier: 3,
        baseline_days: 1,
        ceo_tag_weight: 4,
        surge_hours: 1,
      },
      watchlists: {
        ...ng.watchlists,
        founders: [{ brand: 'Zuripay', handle: 'zuriboss' }],
      },
    };
    const zuripay = await project([], ['ng']);
    await zuripay.mentions(2, (index) => minutesAgo(index), {
      text: 'refund @ZuriBoss',
    });
    await zuripay.mentions(1, () => minutesAgo(30), { author: 'third' });
    const { outputs } = fakeOutputs();
    expect(
      await checkSpikes({ ...deps(outputs), packs: [pack] }),
    ).toMatchObject({ detected: 1 });
    const [spike] = await db
      .select()
      .from(schema.spikes)
      .where(eq(schema.spikes.projectId, zuripay.id));
    expect(spikeAlertSchema.parse(spike?.alert)).toMatchObject({
      weightedCount: 9,
      founderTags: 2,
    });
    expect(spike?.cooldownUntil).toEqual(new Date(now.getTime() + MS_PER_HOUR));
  });

  it('does not send old spikes to a route added afterwards', async () => {
    const zuripay = await project();
    await zuripay.mentions(6, (index) => minutesAgo(index));
    await checkSpikes(deps(fakeOutputs().outputs));
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
      }),
    );
    const { outputs, alerts } = fakeOutputs();
    await checkSpikes(deps(outputs));
    expect(alerts).toHaveLength(0);
  });
});

describe('spike evaluation time', () => {
  const bound = 2 * config.SPIKE_CHECK_MINUTES * MS_PER_MINUTE;
  const at = (offset: number) => (base: SpikeDeps) => ({
    ...base,
    now: () => new Date(now.getTime() + offset),
  });

  async function pileOn() {
    const zuripay = await project(['ZuriCEO']);
    await zuripay.mentions(2, (index) => minutesAgo(index * 5), {
      text: 'refund me now @zuriceo',
    });
    await zuripay.mentions(1, () => minutesAgo(20), { author: 'third' });
    const [row] = await db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.id, zuripay.id));
    if (row === undefined) throw new Error('no project');
    return row;
  }

  async function spikesOf(projectId: string) {
    return db
      .select()
      .from(schema.spikes)
      .where(eq(schema.spikes.projectId, projectId));
  }

  it('evaluates the captured window when the job runs within the bound', async () => {
    const row = await pileOn();
    const late = at(bound - MS_PER_MINUTE)(deps(fakeOutputs().outputs));
    expect(await runSpikeProject(late, row, now)).toMatchObject({
      detected: 1,
    });
    const [spike] = await spikesOf(row.id);
    expect(spike?.detectedAt).toEqual(now);
  });

  it('coalesces to the current window when the job runs past the bound', async () => {
    const row = await pileOn();
    const later = at(bound + config.SPIKE_WINDOW_MINUTES * MS_PER_MINUTE)(
      deps(fakeOutputs().outputs),
    );
    expect(await runSpikeProject(later, row, now)).toMatchObject({
      detected: 0,
    });
    expect(await spikesOf(row.id)).toEqual([]);
  });

  it('never lets an older evaluation rewind a newer spike', async () => {
    const row = await pileOn();
    const current = deps(fakeOutputs().outputs);
    await runSpikeProject(current, row, now);
    await runSpikeProject(
      current,
      row,
      new Date(now.getTime() - 5 * MS_PER_MINUTE),
    );
    expect(await spikesOf(row.id)).toHaveLength(1);
  });

  it('sends no further alert once ownership is lost after the first route, leaving the rest pending', async () => {
    const row = await pileOn();
    for (const webhookUrl of [
      'https://hooks.slack.com/a',
      'https://hooks.slack.com/b',
    ])
      await db.transaction((tx) =>
        addRoute(tx, key, {
          projectId: row.id,
          match: {},
          output: { kind: 'slack', webhookUrl },
        }),
      );
    const owner = new AbortController();
    const { outputs, alerts } = fakeOutputs(() => {
      owner.abort();
      return undefined;
    });
    expect(
      await runSpikeProject(
        { ...deps(outputs), signal: owner.signal },
        row,
        now,
      ),
    ).toMatchObject({ detected: 1, sent: 1, failed: 0, retry: null });
    expect(alerts).toHaveLength(1);
    const statuses = await db
      .select({ status: schema.spikeDeliveries.status })
      .from(schema.spikeDeliveries)
      .innerJoin(
        schema.spikes,
        eq(schema.spikes.id, schema.spikeDeliveries.spikeId),
      )
      .where(eq(schema.spikes.projectId, row.id));
    expect(statuses.map(({ status }) => status).sort()).toEqual([
      'pending',
      'sent',
    ]);
  });

  it('stops starting spike alerts once the job budget is spent and sends the rest once each on the next check', async () => {
    const row = await pileOn();
    for (let index = 0; index < SLOW_ROUTES; index += 1)
      await db.transaction((tx) =>
        addRoute(tx, key, {
          projectId: row.id,
          match: {},
          output: {
            kind: 'slack',
            webhookUrl: `https://hooks.slack.com/${String(index)}`,
          },
        }),
      );
    let spent = 0;
    const { outputs, alerts } = fakeOutputs(() => {
      spent += SLOW_SEND_MS;
      return undefined;
    });
    const budgeted: SpikeDeps = {
      ...deps(outputs),
      now: () => new Date(now.getTime() + spent),
      config: { ...config, OUTPUT_JOB_BUDGET_MS: JOB_BUDGET_MS },
    };
    expect(await runSpikeProject(budgeted, row, now)).toMatchObject({
      detected: 1,
      sent: SENDS_WITHIN_BUDGET,
      retry: null,
    });
    expect(await runSpikeProject(budgeted, row, now)).toMatchObject({
      sent: SLOW_ROUTES - SENDS_WITHIN_BUDGET,
    });
    expect(alerts).toHaveLength(SLOW_ROUTES);
    const deliveries = await db
      .select({ status: schema.spikeDeliveries.status })
      .from(schema.spikeDeliveries);
    expect(deliveries.map(({ status }) => status)).toEqual(
      Array.from({ length: SLOW_ROUTES }, () => 'sent'),
    );
  });

  it('records a late spike without turning on a surge that has already ended', async () => {
    const row = await pileOn();
    const [source] = await db
      .insert(schema.sources)
      .values({ projectId: row.id, type: 'x', pollIntervalMinutes: 30 })
      .returning();
    if (source === undefined) throw new Error('no source');
    const late = at(90 * MS_PER_MINUTE)({
      ...deps(fakeOutputs().outputs),
      config: { ...config, SPIKE_SURGE_HOURS: 1, SPIKE_CHECK_MINUTES: 60 },
    });
    expect(await runSpikeProject(late, row, now)).toMatchObject({
      detected: 1,
    });
    const [spike] = await spikesOf(row.id);
    expect(spikeAlertSchema.parse(spike?.alert).surge).toBeNull();
    const [after] = await db
      .select({ surgeUntil: schema.sources.surgeUntil })
      .from(schema.sources)
      .where(eq(schema.sources.id, source.id));
    expect(after?.surgeUntil).toBeNull();
  });
});

describe('surge within the X cap', () => {
  async function spikeWithSpend(spentUsd: number) {
    const zuripay = await project();
    const sourceId = await zuripay.xSource();
    await db.insert(schema.runs).values({
      sourceId,
      startedAt: minutesAgo(30),
      costUsd: 2,
    });
    await db.insert(schema.budgets).values({
      projectId: zuripay.id,
      provider: 'x',
      month: budgetMonth(now),
      capUsd: 10,
      spentUsd,
    });
    await zuripay.mentions(6, (index) => minutesAgo(index));
    await checkSpikes(deps(fakeOutputs().outputs));
    const [spike] = await db
      .select()
      .from(schema.spikes)
      .where(eq(schema.spikes.projectId, zuripay.id));
    const [source] = await db
      .select()
      .from(schema.sources)
      .where(eq(schema.sources.id, sourceId));
    return { surge: spikeAlertSchema.parse(spike?.alert).surge, source };
  }

  it('grants the full surge when the projection fits', async () => {
    const { surge, source } = await spikeWithSpend(1);
    expect(surge).toMatchObject({
      requestedHours: 3,
      grantedHours: 3,
      projectedCostUsd: 6,
      remainingBudgetUsd: 9,
    });
    expect(source?.surgeUntil).toEqual(
      new Date(now.getTime() + 3 * MS_PER_HOUR),
    );
  });

  it('shortens the surge to what the remaining budget covers', async () => {
    const { surge, source } = await spikeWithSpend(8);
    expect(surge).toMatchObject({ grantedHours: 1, remainingBudgetUsd: 2 });
    expect(source?.surgeUntil).toEqual(new Date(now.getTime() + MS_PER_HOUR));
  });

  it('fits the surge to the configured cap, not a stale budget row', async () => {
    const zuripay = await project();
    const sourceId = await zuripay.xSource();
    await zuripay.mentions(6, (index) => minutesAgo(index));
    await db
      .insert(schema.runs)
      .values({ sourceId, startedAt: minutesAgo(30), costUsd: 2 });
    await db.insert(schema.budgets).values({
      projectId: zuripay.id,
      provider: 'x',
      month: budgetMonth(now),
      capUsd: 10,
      spentUsd: 1,
    });
    await checkSpikes({
      ...deps(fakeOutputs().outputs),
      config: { ...config, X_MONTHLY_CAP_USD: 2 },
    });
    const [spike] = await db
      .select()
      .from(schema.spikes)
      .where(eq(schema.spikes.projectId, zuripay.id));
    expect(spikeAlertSchema.parse(spike?.alert).surge).toMatchObject({
      remainingBudgetUsd: 1,
      grantedHours: 0.5,
    });
  });

  it('skips the surge when nothing is left, even with no recent X spend', async () => {
    const zuripay = await project();
    await zuripay.xSource();
    await db.insert(schema.budgets).values({
      projectId: zuripay.id,
      provider: 'x',
      month: budgetMonth(now),
      capUsd: 10,
      spentUsd: 10,
    });
    await zuripay.mentions(6, (index) => minutesAgo(index));
    await checkSpikes(deps(fakeOutputs().outputs));
    const [spike] = await db
      .select()
      .from(schema.spikes)
      .where(eq(schema.spikes.projectId, zuripay.id));
    expect(spikeAlertSchema.parse(spike?.alert).surge).toMatchObject({
      grantedHours: 0,
      until: null,
    });
  });

  it('skips the surge when less than one surge poll fits', async () => {
    const { surge, source } = await spikeWithSpend(9.95);
    expect(surge).toMatchObject({ grantedHours: 0, until: null });
    expect(source?.surgeUntil).toBeNull();
  });
});
