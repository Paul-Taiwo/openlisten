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
} from '@openlisten/core';
import {
  createTestDatabase,
  testConfig,
  testEnv,
} from '@openlisten/core/testing';
import {
  addRoute,
  spikeAlertSchema,
  type SpikeAlert,
} from '@openlisten/outputs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { MS_PER_HOUR, MS_PER_MINUTE } from '../src/constants.ts';
import { checkSpikes as runSpikes } from '../src/spikes/checkSpikes.ts';
import type {
  OutputClient,
  SpikeDeps,
  WorkspaceAdmission,
} from '../src/types.ts';
import { admitted } from './fakes/admitted.ts';

const checkSpikes = (deps: SpikeDeps) =>
  runSpikes({
    db: deps.db,
    outputs: deps.outputs,
    logger: deps.logger,
    now: deps.now,
    runtimeFor: () => Promise.resolve(admitted(deps)),
  });

const key = randomBytes(32).toString('base64');
const now = new Date('2026-10-14T12:00:00Z');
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

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

const { mockWorkspaceFetch } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
}));

vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation(actual.workspaceFetch);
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
  };
}

async function project(founderHandles: string[] = [], packs: string[] = []) {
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

  const notAdmitted: WorkspaceAdmission[] = [
    { kind: 'skip', reason: 'suspended' },
    { kind: 'defer', workspaceId: DEFAULT_WORKSPACE_ID, reason: 'locked' },
  ];

  it.each(notAdmitted)(
    'detects and sends nothing for a project whose workspace is not admitted: %o',
    async (admission) => {
      const zuripay = await project(['ZuriCEO']);
      await zuripay.mentions(2, (index) => minutesAgo(index * 5), {
        text: 'refund me now @zuriceo',
      });
      await zuripay.mentions(1, () => minutesAgo(20), { author: 'third' });
      const { outputs, alerts } = fakeOutputs();
      const base = deps(outputs);
      expect(
        await runSpikes({
          db: base.db,
          outputs: base.outputs,
          logger: base.logger,
          now: base.now,
          runtimeFor: () => Promise.resolve(admission),
        }),
      ).toEqual({ detected: 0, sent: 0, failed: 0 });
      expect(alerts).toHaveLength(0);
      expect(
        await db
          .select()
          .from(schema.spikes)
          .where(eq(schema.spikes.projectId, zuripay.id)),
      ).toEqual([]);
    },
  );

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
    await zuripay.mentions(3, (index) => minutesAgo(index + 5));
    await addRoute(db, key, {
      projectId: zuripay.id,
      match: { label: 'praise' },
      output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
    });
    await addRoute(db, key, {
      projectId: zuripay.id,
      match: {},
      output: { kind: 'linear', apiKey: 'k', teamId: 't' },
    });
    const { outputs, alerts, fetches } = fakeOutputs();
    expect(await checkSpikes(deps(outputs))).toEqual({
      detected: 1,
      sent: 1,
      failed: 0,
    });
    expect(alerts).toHaveLength(1);
    const built = mockWorkspaceFetch.mock.calls.flatMap(
      ([, workspaceId, purpose], index) =>
        mockWorkspaceFetch.mock.results[index]?.value === fetches[0]
          ? [`${workspaceId}:${purpose}`]
          : [],
    );
    expect(built).toEqual([`${DEFAULT_WORKSPACE_ID}:delivery`]);
    expect(alerts[0]).toMatchObject({
      mentions: 6,
      labelCounts: [
        { label: 'complaint', count: 3 },
        { label: 'unlabelled', count: 3 },
      ],
      surge: null,
    });
    expect(alerts[0]?.topPosts).toHaveLength(4);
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
    await addRoute(db, key, {
      projectId: zuripay.id,
      match: {},
      output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
    });
    const flaky = fakeOutputs(() => new Error('socket hang up'));
    await expect(checkSpikes(deps(flaky.outputs))).rejects.toThrow();
    const healthy = fakeOutputs();
    expect(await checkSpikes(deps(healthy.outputs))).toMatchObject({
      detected: 0,
      sent: 1,
    });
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
    await addRoute(db, key, {
      projectId: zuripay.id,
      match: {},
      output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
    });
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
    await addRoute(db, key, {
      projectId: healthyProject.id,
      match: {},
      output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
    });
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
    const routeId = await addRoute(db, key, {
      projectId: zuripay.id,
      match: {},
      output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/b' },
    });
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
    await addRoute(db, key, {
      projectId: zuripay.id,
      match: {},
      output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/a' },
    });
    const { outputs, alerts } = fakeOutputs();
    await checkSpikes(deps(outputs));
    expect(alerts).toHaveLength(0);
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
