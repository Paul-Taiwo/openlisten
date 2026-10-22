import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  destinationConnections,
  oauthApplications,
  projects,
  providerCleanup,
  routes,
} from '../src/db/schema.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';

const AT = new Date('2026-10-20T10:00:00Z');
const LATER = new Date('2026-10-21T10:00:00Z');

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let slackApp: string;
let linearApp: string;

async function project(name: string): Promise<string> {
  const [row] = await db
    .insert(projects)
    .values({ workspaceId: DEFAULT_WORKSPACE_ID, name, description: name })
    .returning({ id: projects.id });
  if (row === undefined) throw new Error('project insert returned no row');
  return row.id;
}

async function application(provider: 'slack' | 'linear'): Promise<string> {
  const [row] = await db
    .insert(oauthApplications)
    .values({ provider, generation: 1, secrets: 'sealed' })
    .returning({ id: oauthApplications.id });
  if (row === undefined) throw new Error('app insert returned no row');
  return row.id;
}

async function connection(
  projectId: string,
  values: Partial<typeof destinationConnections.$inferInsert> = {},
): Promise<string> {
  const [row] = await db
    .insert(destinationConnections)
    .values({
      projectId,
      provider: 'slack',
      applicationId: slackApp,
      details: 'sealed',
      ...values,
    })
    .returning({ id: destinationConnections.id });
  if (row === undefined) throw new Error('connection insert returned no row');
  return row.id;
}

function route(projectId: string, connectionId: string | null) {
  return db.insert(routes).values({
    projectId,
    match: {},
    outputType: 'slack',
    outputConfig: 'sealed',
    connectionId,
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  slackApp = await application('slack');
  linearApp = await application('linear');
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('destination connection constraints', () => {
  it('keeps manual destinations valid with no connection', async () => {
    await expect(route(await project('Manual'), null)).resolves.toBeDefined();
  });

  it('refuses a destination that points at another project’s connection', async () => {
    const owner = await project('Owner');
    const other = await project('Other');
    const id = await connection(owner);
    await expect(route(other, id)).rejects.toThrow();
    await expect(route(owner, id)).resolves.toBeDefined();
  });

  it('allows one destination per connection', async () => {
    const owner = await project('Single');
    const id = await connection(owner);
    await route(owner, id);
    await expect(route(owner, id)).rejects.toThrow();
  });

  it('refuses a connection whose provider differs from its application', async () => {
    await expect(
      connection(await project('Mismatch'), { applicationId: linearApp }),
    ).rejects.toThrow();
  });

  it('refuses stored tokens or a refresh claim on a Slack connection', async () => {
    const owner = await project('Webhook only');
    await expect(
      connection(owner, { credentials: 'sealed', accessExpiresAt: LATER }),
    ).rejects.toThrow();
    await expect(
      connection(owner, {
        refreshState: 'running',
        refreshToken: randomUUID(),
        refreshStartedAt: AT,
      }),
    ).rejects.toThrow();
  });

  it('needs Linear credentials while active and a full claim while refreshing', async () => {
    const owner = await project('Linear');
    const linear = { provider: 'linear' as const, applicationId: linearApp };
    await expect(connection(owner, linear)).rejects.toThrow();
    const sealed = { ...linear, credentials: 'sealed', accessExpiresAt: LATER };
    await expect(
      connection(owner, { ...sealed, refreshState: 'running' }),
    ).rejects.toThrow();
    await expect(
      connection(owner, {
        ...sealed,
        refreshState: 'running',
        refreshToken: randomUUID(),
        refreshStartedAt: AT,
      }),
    ).rejects.toThrow();
    await expect(
      connection(owner, {
        ...sealed,
        refreshState: 'running',
        refreshToken: randomUUID(),
        refreshStartedAt: AT,
        refreshClaimRevision: 1,
      }),
    ).resolves.toBeDefined();
    await expect(
      connection(owner, { ...linear, state: 'disconnected' }),
    ).rejects.toThrow();
    await expect(
      connection(owner, {
        ...linear,
        state: 'disconnected',
        disconnectedAt: AT,
      }),
    ).resolves.toBeDefined();
  });
});

describe('provider cleanup constraints', () => {
  const cleanup = (values: Partial<typeof providerCleanup.$inferInsert> = {}) =>
    db
      .insert(providerCleanup)
      .values({
        provider: 'slack',
        applicationId: slackApp,
        sourceKind: 'connection',
        sourceId: randomUUID(),
        sourceGeneration: 1,
        operation: 'slack-manual',
        state: 'manual',
        reason: 'manual-required',
        finishedAt: AT,
        createdAt: AT,
        expiresAt: LATER,
        ...values,
      })
      .returning({ id: providerCleanup.id });

  it('pairs each operation with its provider', async () => {
    await expect(
      cleanup({ operation: 'discord-webhook-delete' }),
    ).rejects.toThrow();
  });

  it('needs a payload while work remains and drops it on success', async () => {
    await expect(
      cleanup({ state: 'pending', reason: null, finishedAt: null }),
    ).rejects.toThrow();
    await expect(
      cleanup({ state: 'succeeded', reason: null, payload: 'sealed' }),
    ).rejects.toThrow();
  });

  it('needs an ambiguous-result reason and an owner for an uncertain outcome', async () => {
    const uncertain = {
      state: 'uncertain' as const,
      finishedAt: null,
      payload: 'sealed',
    };
    await expect(
      cleanup({
        ...uncertain,
        reason: 'ambiguous-result',
      }),
    ).rejects.toThrow();
    await expect(
      cleanup({
        ...uncertain,
        reason: 'expired',
        executionToken: randomUUID(),
        startedAt: AT,
      }),
    ).rejects.toThrow();
    await expect(
      cleanup({
        ...uncertain,
        reason: 'ambiguous-result',
        executionToken: randomUUID(),
        startedAt: AT,
      }),
    ).resolves.toBeDefined();
  });

  it('refuses a manual or uncertain outcome with no reason', async () => {
    await expect(cleanup({ reason: null })).rejects.toThrow();
    await expect(
      cleanup({
        state: 'uncertain',
        reason: null,
        finishedAt: null,
        payload: 'sealed',
        executionToken: randomUUID(),
        startedAt: AT,
      }),
    ).rejects.toThrow();
  });

  it('keeps cleanup evidence when its project is deleted, without a project', async () => {
    const owner = await project('Deleted later');
    const [row] = await cleanup({ projectId: owner });
    await db.delete(projects).where(eq(projects.id, owner));
    const [kept] = await db
      .select({ projectId: providerCleanup.projectId })
      .from(providerCleanup)
      .where(eq(providerCleanup.id, row?.id ?? ''));
    expect(kept).toEqual({ projectId: null });
  });

  it('records each source generation and operation once', async () => {
    const sourceId = randomUUID();
    await cleanup({ sourceId });
    await expect(cleanup({ sourceId })).rejects.toThrow();
    await expect(
      cleanup({ sourceId, sourceGeneration: 2 }),
    ).resolves.toBeDefined();
  });
});
