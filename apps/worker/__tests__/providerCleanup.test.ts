import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  PROVIDER_CLEANUP_INSPECTIONS,
  claimProviderCleanup,
  decryptBound,
  createDb,
  createLogger,
  encryptBound,
  finishProviderCleanup,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase, testEnv } from '@openlisten/core/testing';
import {
  OutputRejectedError,
  ProviderUnavailableError,
  type deleteDiscordWebhook,
} from '@openlisten/outputs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { providerCleanupContext } from '../../../packages/core/src/crypto/providerCleanupContext.ts';
import { runProviderCleanup } from '../src/cleanup/runProviderCleanup.ts';

const { oauthApplications, projects, providerCleanup, workspaces } = schema;
const KEY = randomBytes(32).toString('base64');
const env = testEnv({ ENCRYPTION_KEY: KEY });
const AT = new Date('2026-10-20T10:00:00Z');
const HOUR = 3_600_000;

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
let appId: string;

async function queued(
  values: Partial<typeof providerCleanup.$inferInsert> = {},
  payload: unknown = {
    operation: 'discord-webhook-delete',
    webhookId: '1234',
    webhookToken: 'invented-token',
  },
) {
  const id = randomUUID();
  await db.insert(providerCleanup).values({
    id,
    provider: 'discord',
    applicationId: appId,
    projectId,
    sourceKind: 'connection',
    sourceId: randomUUID(),
    sourceGeneration: 1,
    operation: 'discord-webhook-delete',
    state: 'pending',
    payload: encryptBound(
      JSON.stringify(payload),
      KEY,
      providerCleanupContext('discord', appId, id),
    ),
    nextAttemptAt: AT,
    createdAt: new Date(AT.getTime() - HOUR),
    expiresAt: new Date(AT.getTime() + 24 * HOUR),
    ...values,
  });
  return id;
}

async function row(id: string) {
  const [found] = await db
    .select()
    .from(providerCleanup)
    .where(eq(providerCleanup.id, id));
  if (found === undefined) throw new Error('no cleanup row');
  return found;
}

async function claim() {
  return (await claimProviderCleanup(db, env, AT, PROVIDER_CLEANUP_INSPECTIONS))
    .claim;
}

function run(deleteWebhook: typeof deleteDiscordWebhook) {
  return runProviderCleanup({
    db,
    env,
    now: () => AT,
    logger: createLogger({ name: 'test', level: 'silent' }),
    deleteWebhook,
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Zuripay',
    })
    .returning({ id: projects.id });
  projectId = project?.id ?? '';
  const [app] = await db
    .insert(oauthApplications)
    .values({ provider: 'discord', generation: 1, enabled: true, secrets: 'x' })
    .returning({ id: oauthApplications.id });
  appId = app?.id ?? '';
});

beforeEach(async () => {
  await db.delete(providerCleanup);
  await db
    .update(oauthApplications)
    .set({ enabled: true })
    .where(eq(oauthApplications.id, appId));
  await db
    .update(workspaces)
    .set({ status: 'active' })
    .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('claimProviderCleanup', () => {
  it('claims a due deletion with its owned webhook and an owner token', async () => {
    const id = await queued();
    expect(await claim()).toMatchObject({
      id,
      workspaceId: DEFAULT_WORKSPACE_ID,
      attempts: 1,
      webhookId: '1234',
      webhookToken: 'invented-token',
    });
    expect(await row(id)).toMatchObject({ state: 'running', attempts: 1 });
    expect(await claim()).toBeNull();
  });

  it('settles expired, exhausted and project-less work as manual, keeping its evidence', async () => {
    const expired = await queued({ expiresAt: new Date(AT.getTime() - 1) });
    const exhausted = await queued({ attempts: 5 });
    const orphan = await queued({ projectId: null });
    expect(await claim()).toBeNull();
    for (const [id, reason] of [
      [expired, 'expired'],
      [exhausted, 'attempts-exhausted'],
      [orphan, 'scope-unavailable'],
    ] as const) {
      const settled = await row(id);
      expect(settled).toMatchObject({ state: 'manual', reason });
      expect(settled.payload).not.toBeNull();
    }
  });

  it('keeps cleanup sealed under another key byte for byte and stops dispatching it', async () => {
    const originalKey = randomBytes(32).toString('base64');
    const id = randomUUID();
    const sealed = encryptBound(
      JSON.stringify({
        operation: 'discord-webhook-delete',
        webhookId: '1234',
        webhookToken: 'invented-token',
      }),
      originalKey,
      providerCleanupContext('discord', appId, id),
    );
    await queued({ id, payload: sealed });
    const calls: string[] = [];
    await run((webhookId) => {
      calls.push(webhookId);
      return Promise.resolve('deleted');
    });
    const settled = await row(id);
    expect(settled).toMatchObject({
      state: 'manual',
      reason: 'manual-required',
    });
    expect(settled.payload).toBe(sealed);
    expect(
      decryptBound(
        settled.payload ?? '',
        originalKey,
        providerCleanupContext('discord', appId, id),
      ),
    ).toContain('invented-token');
    await run((webhookId) => {
      calls.push(webhookId);
      return Promise.resolve('deleted');
    });
    expect(calls).toEqual([]);
  });

  it.each(['application', 'cleanup'] as const)(
    'never dispatches a valid deletion sealed for another %s id, while a correctly sealed peer is cleaned up',
    async (dimension) => {
      const id = randomUUID();
      const sealed = encryptBound(
        JSON.stringify({
          operation: 'discord-webhook-delete',
          webhookId: '9999',
          webhookToken: 'invented-foreign-token',
        }),
        KEY,
        providerCleanupContext(
          'discord',
          dimension === 'application' ? randomUUID() : appId,
          dimension === 'cleanup' ? randomUUID() : id,
        ),
      );
      await queued({ id, payload: sealed });
      const peer = await queued();
      const calls: string[] = [];
      for (let pass = 0; pass < 2; pass += 1)
        await run((webhookId) => {
          calls.push(webhookId);
          return Promise.resolve('deleted');
        });
      const settled = await row(id);
      expect(settled).toMatchObject({
        state: 'manual',
        reason: 'manual-required',
      });
      expect(settled.payload).toBe(sealed);
      expect(calls).toEqual(['1234']);
      expect(await row(peer)).toMatchObject({
        state: 'succeeded',
        payload: null,
      });
    },
  );

  it('inspects a bounded number of rows per pass, so healthy work behind a backlog is reached later', async () => {
    for (let index = 0; index < PROVIDER_CLEANUP_INSPECTIONS + 10; index += 1)
      await queued({
        expiresAt: new Date(AT.getTime() - 1),
        nextAttemptAt: new Date(AT.getTime() - 2 * HOUR),
      });
    const healthy = await queued();
    const calls: string[] = [];
    const deleteWebhook = () => {
      calls.push('delete');
      return Promise.resolve('deleted' as const);
    };
    await run(deleteWebhook);
    const pending = await db
      .select({ id: providerCleanup.id })
      .from(providerCleanup)
      .where(eq(providerCleanup.state, 'pending'));
    expect(pending.length).toBeGreaterThan(1);
    expect(calls).toEqual([]);
    await run(deleteWebhook);
    expect(calls).toEqual(['delete']);
    expect(await row(healthy)).toMatchObject({ state: 'succeeded' });
  });

  it('postpones without an attempt while the workspace is suspended or the app is off', async () => {
    const id = await queued();
    await db
      .update(workspaces)
      .set({ status: 'suspended' })
      .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
    expect(await claim()).toBeNull();
    const postponed = await row(id);
    expect(postponed).toMatchObject({ state: 'pending', attempts: 0 });
    expect(postponed.nextAttemptAt?.getTime()).toBeGreaterThan(AT.getTime());
  });

  it('never hands the same work to two concurrent claims', async () => {
    await queued();
    const claims = await Promise.all([claim(), claim()]);
    expect(claims.filter((claim) => claim !== null)).toHaveLength(1);
  });
});

describe('finishProviderCleanup', () => {
  it('only the owner finishes, and success drops the secret', async () => {
    const id = await queued();
    const claimed = await claim();
    if (claimed === null) throw new Error('no claim');
    expect(
      await finishProviderCleanup(db, {
        id,
        executionToken: randomUUID(),
        attempts: 1,
        outcome: { kind: 'succeeded' },
        now: AT,
      }),
    ).toBe('lost');
    expect(
      await finishProviderCleanup(db, {
        id,
        executionToken: claimed.executionToken,
        attempts: 1,
        outcome: { kind: 'succeeded' },
        now: AT,
      }),
    ).toBe('finished');
    expect(await row(id)).toMatchObject({
      state: 'succeeded',
      payload: null,
      executionToken: null,
    });
  });
});

describe('runProviderCleanup', () => {
  it.each([
    ['deleted', () => Promise.resolve('deleted' as const), 'succeeded'],
    ['already absent', () => Promise.resolve('absent' as const), 'succeeded'],
    [
      'unavailable',
      () => Promise.reject(new ProviderUnavailableError(503)),
      'pending',
    ],
    [
      'refused by Discord',
      () => Promise.reject(new OutputRejectedError(403, { cause: null })),
      'manual',
    ],
    [
      'an unknown failure',
      () => Promise.reject(new Error('socket')),
      'uncertain',
    ],
  ] as const)('records %s as %s', async (name, result, state) => {
    const id = await queued();
    await run(result);
    expect(await row(id), name).toMatchObject({ state });
  });

  it('keeps the owner on an uncertain outcome and retries a refusal before dispatch', async () => {
    const uncertain = await queued();
    await run(() => Promise.reject(new Error('socket')));
    expect((await row(uncertain)).executionToken).not.toBeNull();
    await db.delete(providerCleanup);
    const refused = await queued();
    await run(async (...args) => {
      await args[2].fetch('https://127.0.0.1/');
      return 'deleted';
    });
    expect(await row(refused)).toMatchObject({
      state: 'pending',
      executionToken: null,
    });
  });
});
