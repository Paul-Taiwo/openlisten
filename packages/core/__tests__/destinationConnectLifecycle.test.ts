import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_WORKSPACE_ID,
  DESTINATION_CREDENTIALS_PURPOSE,
  LINEAR_TEAM_SELECTION_MAX_AGE_MS,
  OAUTH_EXPIRY_BATCH,
} from '../src/constants.ts';
import { decryptBound } from '../src/crypto/decryptBound.ts';
import { destinationCredentialsContext } from '../src/crypto/destinationCredentialsContext.ts';
import { destinationDetailsContext } from '../src/crypto/destinationDetailsContext.ts';
import { providerCleanupContext } from '../src/crypto/providerCleanupContext.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  destinationConnections,
  oauthApplications,
  oauthIntents,
  projects,
  providerCleanup,
  securityEvents,
  sessions,
  users,
} from '../src/db/schema.ts';
import { cancelDestinationConnect } from '../src/oauth/cancelDestinationConnect.ts';
import { claimDestinationCallback } from '../src/oauth/claimDestinationCallback.ts';
import { consumeStagedConnect } from '../src/oauth/consumeStagedConnect.ts';
import { discoverLinearTeams } from '../src/oauth/discoverLinearTeams.ts';
import { expireDestinationIntents } from '../src/oauth/expireDestinationIntents.ts';
import { finishDestinationExchange } from '../src/oauth/finishDestinationExchange.ts';
import { openOAuthIntent } from '../src/oauth/openOAuthIntent.ts';
import { readStagedConnect } from '../src/oauth/readStagedConnect.ts';
import { saveOAuthApplication } from '../src/oauth/saveOAuthApplication.ts';
import { startDestinationConnect } from '../src/oauth/startDestinationConnect.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import type {
  DbTransaction,
  LinearTeamsPage,
  OAuthProvider,
  StagedConnection,
} from '../src/types.ts';

const AT = new Date('2026-10-20T10:00:00Z');
const MINUTE = 60_000;
const KEY = randomBytes(32).toString('base64');
const env = testEnv({ ENCRYPTION_KEY: KEY });
const REDIRECT =
  'https://listen.example.test/api/destinations/oauth/x/callback';
const allow = () => Promise.resolve(true);
const LOCK_WAIT_ATTEMPTS = 200;
const LOCK_WAIT_STEP_MS = 25;
const STAGED: Record<OAuthProvider, StagedConnection> = {
  slack: {
    provider: 'slack',
    webhookUrl: 'https://hooks.slack.com/services/T1/B1/invented',
    channelId: 'C1',
    channelName: '#zuripay-alerts',
    teamId: 'T1',
    teamName: 'Northwind HQ',
    configurationUrl: 'https://northwind.slack.com/services/B1',
  },
  discord: {
    provider: 'discord',
    webhookUrl: 'https://discord.com/api/webhooks/1234/invented-token',
    webhookId: '1234',
    webhookToken: 'invented-token',
    channelId: '55',
    guildId: '66',
    name: 'Openlisten',
  },
  linear: {
    provider: 'linear',
    accessToken: 'invented-access',
    refreshToken: 'invented-refresh',
    accessExpiresAt: '2026-10-21T10:00:00.000Z',
    scopes: ['read', 'issues:create'],
    teams: null,
  },
};

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let actorId: string;
let sessionId: string;
let projectId: string;

async function staged(
  provider: OAuthProvider,
  result: StagedConnection = STAGED[provider],
): Promise<string> {
  const start = await startDestinationConnect(db, env, {
    provider,
    projectId,
    actorId,
    sessionId,
    redirectUri: REDIRECT,
    now: AT,
    authorize: allow,
  });
  if (start.status !== 'started') throw new Error(start.status);
  const claim = await claimDestinationCallback(db, env, {
    provider,
    state: new URL(start.url).searchParams.get('state') ?? '',
    actorId,
    sessionId,
    issuer: 'https://discord.com',
    redirectUri: REDIRECT,
    selectedWorkspaceId: DEFAULT_WORKSPACE_ID,
    denied: false,
    now: AT,
    authorize: allow,
  });
  if (claim.status !== 'claimed') throw new Error(claim.status);
  await finishDestinationExchange(db, env, {
    intentId: claim.claim.intentId,
    executionToken: claim.claim.executionToken,
    result: { kind: 'staged', staged: result },
    now: AT,
  });
  return claim.claim.intentId;
}

function consume(
  intentId: string,
  overrides: {
    sessionId?: string;
    now?: Date;
    selectedWorkspaceId?: string;
    redirectUri?: string;
    providers?: readonly OAuthProvider[];
    teamId?: string;
    authorize?: (tx: DbTransaction) => Promise<boolean>;
  } = {},
) {
  return db.transaction((tx) =>
    consumeStagedConnect(tx, KEY, {
      intentId,
      projectId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      actorId,
      sessionId: overrides.sessionId ?? sessionId,
      selectedWorkspaceId:
        overrides.selectedWorkspaceId ?? DEFAULT_WORKSPACE_ID,
      redirectUriFor: () => overrides.redirectUri ?? REDIRECT,
      now: overrides.now ?? AT,
      providers: overrides.providers ?? ['slack', 'discord'],
      teamId: overrides.teamId ?? null,
      authorize: overrides.authorize ?? allow,
    }),
  );
}

async function untilWaiting() {
  for (let attempt = 0; attempt < LOCK_WAIT_ATTEMPTS; attempt += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
    );
    if ((row?.waiting ?? 0) > 0) return;
    await setTimeout(LOCK_WAIT_STEP_MS);
  }
  throw new Error('Activation never waited on the held intent row');
}

async function intent(id: string) {
  const [row] = await db
    .select()
    .from(oauthIntents)
    .where(eq(oauthIntents.id, id));
  if (row === undefined) throw new Error('no intent');
  return row;
}

async function cleanupFor(intentId: string) {
  const [row] = await db
    .select()
    .from(providerCleanup)
    .where(eq(providerCleanup.sourceId, intentId));
  return row;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  const [user] = await db
    .insert(users)
    .values({
      email: 'admin@example.test',
      passwordHash: 'unused',
      superAdmin: true,
      passwordChangedAt: AT,
    })
    .returning({ id: users.id });
  actorId = user?.id ?? '';
  const [session] = await db
    .insert(sessions)
    .values({
      tokenDigest: 'invented-session',
      userId: actorId,
      expiresAt: new Date(AT.getTime() + 600 * MINUTE),
    })
    .returning({ id: sessions.id });
  sessionId = session?.id ?? '';
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Zuripay',
    })
    .returning({ id: projects.id });
  projectId = project?.id ?? '';
});

beforeEach(async () => {
  await db.delete(providerCleanup);
  await db.delete(destinationConnections);
  await db.delete(securityEvents);
  await db.delete(oauthIntents);
  await db.delete(oauthApplications);
  for (const provider of ['slack', 'discord', 'linear'] as const)
    await saveOAuthApplication(
      db,
      env,
      {
        provider,
        applicationId: null,
        revision: null,
        clientId: `${provider}-client`,
        clientSecret: `${provider}-secret`,
        enabled: true,
      },
      { acknowledged: false, actorUserId: actorId, now: AT, authorize: allow },
    );
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('readStagedConnect', () => {
  it('shows the staged destination to its owner only, without secrets', async () => {
    const id = await staged('slack');
    const view = await readStagedConnect(db, env, {
      intentId: id,
      projectId,
      actorId,
      sessionId,
      now: AT,
    });
    expect(view).toMatchObject({
      provider: 'slack',
      account: 'Northwind HQ',
      target: '#zuripay-alerts',
    });
    expect(JSON.stringify(view)).not.toContain('hooks.slack.com');
    expect(
      await readStagedConnect(db, env, {
        intentId: id,
        projectId,
        actorId,
        sessionId: actorId,
        now: AT,
      }),
    ).toBeNull();
  });
});

describe('readStagedConnect for Discord', () => {
  it('names the server and channel by id, so same-named webhooks stay distinct', async () => {
    const view = async (channelId: string) => {
      const id = await staged('discord', {
        provider: 'discord',
        webhookUrl: 'https://discord.com/api/webhooks/1234/invented-token',
        webhookId: '1234',
        webhookToken: 'invented-token',
        channelId,
        guildId: '66',
        name: 'Openlisten',
      });
      return readStagedConnect(db, env, {
        intentId: id,
        projectId,
        actorId,
        sessionId,
        now: AT,
      });
    };
    const first = await view('55');
    const second = await view('77');
    expect(first).toMatchObject({
      account: 'Server ID 66',
      target: 'Channel ID 55',
    });
    expect(second?.target).toBe('Channel ID 77');
    expect(JSON.stringify([first, second])).not.toContain('invented-token');
  });
});

describe('consumeStagedConnect', () => {
  it('creates a sealed connection, drops the staged secret and audits it', async () => {
    const id = await staged('slack');
    const outcome = await consume(id);
    if (outcome.status !== 'consumed') throw new Error(outcome.status);
    expect(outcome.routeId).toBe((await intent(id)).routeId);
    const [connection] = await db.select().from(destinationConnections);
    if (connection === undefined) throw new Error('no connection');
    expect(connection).toMatchObject({
      provider: 'slack',
      state: 'active',
      credentials: null,
    });
    expect(connection.details).not.toContain('zuripay-alerts');
    expect(
      JSON.parse(
        decryptBound(
          connection.details,
          KEY,
          destinationDetailsContext(
            DEFAULT_WORKSPACE_ID,
            projectId,
            'slack',
            connection.id,
          ),
        ),
      ),
    ).toMatchObject({ channelName: '#zuripay-alerts' });
    const row = await intent(id);
    expect(row.state).toBe('activated');
    expect(openOAuthIntent(row, KEY)?.staged).toBeNull();
    expect(
      await db
        .select({ operation: securityEvents.operation })
        .from(securityEvents),
    ).toContainEqual({ operation: 'destination.connect' });
    expect(await consume(id)).toEqual({ status: 'missing' });
  });

  it('refuses another session, an expired review and a turned-off app', async () => {
    const id = await staged('slack');
    expect(await consume(id, { sessionId: actorId })).toEqual({
      status: 'missing',
    });
    expect(
      await consume(id, { now: new Date(AT.getTime() + 31 * MINUTE) }),
    ).toEqual({
      status: 'missing',
    });
    await db
      .update(oauthApplications)
      .set({ enabled: false })
      .where(eq(oauthApplications.provider, 'slack'));
    expect(await consume(id)).toEqual({ status: 'unavailable' });
    expect(await db.select().from(destinationConnections)).toEqual([]);
  });

  it.each([
    ['a new client app', 'slack-replacement', true],
    ['a changed client secret', null, false],
  ])(
    'refuses to save after %s, keeping the review for cleanup',
    async (name, clientId, acknowledged) => {
      const id = await staged('slack');
      const [app] = await db
        .select()
        .from(oauthApplications)
        .where(eq(oauthApplications.provider, 'slack'));
      await saveOAuthApplication(
        db,
        env,
        {
          provider: 'slack',
          applicationId: app?.id ?? null,
          revision: app?.revision ?? null,
          clientId,
          clientSecret: 'slack-rotated-secret',
          enabled: true,
        },
        { acknowledged, actorUserId: actorId, now: AT, authorize: allow },
      );
      expect(await consume(id), name).toEqual({ status: 'unavailable' });
      expect((await intent(id)).state).toBe('staged');
      expect(await db.select().from(destinationConnections)).toEqual([]);
      expect(
        await db
          .select()
          .from(securityEvents)
          .where(eq(securityEvents.operation, 'destination.connect')),
      ).toEqual([]);
    },
  );

  it('refuses to save after the workspace selection or server address changed', async () => {
    const id = await staged('slack');
    expect(await consume(id, { selectedWorkspaceId: randomUUID() })).toEqual({
      status: 'changed',
    });
    expect(
      await consume(id, {
        redirectUri:
          'https://moved.example.test/api/destinations/oauth/slack/callback',
      }),
    ).toEqual({ status: 'changed' });
    expect((await intent(id)).state).toBe('staged');
    expect(await db.select().from(destinationConnections)).toEqual([]);
  });

  it('refuses before any write when authority is lost while the intent row is held', async () => {
    const id = await staged('slack');
    const holder = createDb(testDb.url);
    const signals = {
      locked: (): void => undefined,
      release: (): void => undefined,
    };
    const locked = new Promise<void>((resolve) => {
      signals.locked = resolve;
    });
    const released = new Promise<void>((resolve) => {
      signals.release = resolve;
    });
    const live = async (tx: DbTransaction) => {
      const [user] = await tx
        .select({ superAdmin: users.superAdmin })
        .from(users)
        .where(eq(users.id, actorId));
      return user?.superAdmin === true;
    };
    const started: Promise<unknown>[] = [];
    try {
      started.push(
        holder.transaction(async (tx) => {
          await tx
            .select({ id: oauthIntents.id })
            .from(oauthIntents)
            .where(eq(oauthIntents.id, id))
            .for('update');
          signals.locked();
          await released;
        }),
      );
      await locked;
      const pending = consume(id, { authorize: live });
      started.push(pending);
      await untilWaiting();
      await db
        .update(users)
        .set({ superAdmin: false })
        .where(eq(users.id, actorId));
      signals.release();
      expect(await pending).toEqual({ status: 'refused' });
      expect((await intent(id)).state).toBe('staged');
      expect(await db.select().from(destinationConnections)).toEqual([]);
    } finally {
      signals.release();
      await Promise.allSettled(started);
      await holder.$client.end();
      await db
        .update(users)
        .set({ superAdmin: true })
        .where(eq(users.id, actorId));
    }
  });

  it('refuses a provider the caller has not enabled', async () => {
    expect(await consume(await staged('linear'))).toEqual({
      status: 'unsupported',
    });
  });
});

describe('cancel and expiry', () => {
  const cancel = (intentId: string, authorize = allow) =>
    cancelDestinationConnect(db, env, {
      intentId,
      projectId,
      actorId,
      sessionId,
      now: AT,
      authorize,
    });

  it('cancels nothing when authority is gone inside the transaction', async () => {
    const id = await staged('discord');
    expect(await cancel(id, () => Promise.resolve(false))).toBe('refused');
    expect((await intent(id)).state).toBe('staged');
    expect(await db.select().from(providerCleanup)).toEqual([]);
  });

  it('settles unreadable reviews as failed so later reviews still expire', async () => {
    const healthy = await staged('discord');
    const template = await intent(healthy);
    await db.insert(oauthIntents).values(
      [...Array(OAUTH_EXPIRY_BATCH).keys()].map((index) => ({
        ...template,
        id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        stateDigest: createHash('sha256').update(String(index)).digest('hex'),
        payload: 'v2.unreadable.unreadable.unreadable',
      })),
    );
    const later = new Date(AT.getTime() + 31 * MINUTE);
    expect(await expireDestinationIntents(db, env, later)).toBe(0);
    expect(await expireDestinationIntents(db, env, later)).toBe(1);
    expect((await intent(healthy)).state).toBe('expired');
    expect(await cleanupFor(healthy)).toMatchObject({ state: 'pending' });
    const states = await db
      .select({ state: oauthIntents.state })
      .from(oauthIntents);
    expect(states.filter((row) => row.state === 'failed')).toHaveLength(
      OAUTH_EXPIRY_BATCH,
    );
  });

  it('queues deletion of a Discord webhook created for a cancelled review', async () => {
    const id = await staged('discord');
    expect(await cancel(id)).toBe('cancelled');
    const cleanup = await cleanupFor(id);
    if (cleanup === undefined || cleanup.payload === null)
      throw new Error('no cleanup payload');
    expect(cleanup).toMatchObject({
      provider: 'discord',
      operation: 'discord-webhook-delete',
      state: 'pending',
      reason: null,
      projectId,
      target: 'Server ID 66 · Channel ID 55',
    });
    expect(
      JSON.parse(
        decryptBound(
          cleanup.payload,
          KEY,
          providerCleanupContext('discord', cleanup.applicationId, cleanup.id),
        ),
      ),
    ).toEqual({
      operation: 'discord-webhook-delete',
      webhookId: '1234',
      webhookToken: 'invented-token',
    });
    const row = await intent(id);
    expect(row.state).toBe('cancelled');
    expect(openOAuthIntent(row, KEY)?.staged).toBeNull();
  });

  it('records manual cleanup for Slack and a shared-grant handoff for Linear', async () => {
    const slack = await staged('slack');
    const linear = await staged('linear');
    await cancel(slack);
    await cancel(linear);
    expect(await cleanupFor(slack)).toMatchObject({
      operation: 'slack-manual',
      state: 'manual',
      reason: 'manual-required',
    });
    expect(await cleanupFor(linear)).toMatchObject({
      operation: 'linear-revoke',
      state: 'manual',
      reason: 'shared-authorization',
      payload: null,
    });
  });

  it('cancels an unanswered attempt without cleanup', async () => {
    const start = await startDestinationConnect(db, env, {
      provider: 'slack',
      projectId,
      actorId,
      sessionId,
      redirectUri: REDIRECT,
      now: AT,
      authorize: allow,
    });
    expect(start.status).toBe('started');
    const [row] = await db.select().from(oauthIntents);
    expect(await cancel(row?.id ?? '')).toBe('cancelled');
    expect(await db.select().from(providerCleanup)).toEqual([]);
  });

  it('expires stale attempts and stale reviews, keeping the cleanup', async () => {
    const reviewed = await staged('discord');
    await startDestinationConnect(db, env, {
      provider: 'slack',
      projectId,
      actorId,
      sessionId,
      redirectUri: REDIRECT,
      now: AT,
      authorize: allow,
    });
    expect(
      await expireDestinationIntents(
        db,
        env,
        new Date(AT.getTime() + 5 * MINUTE),
      ),
    ).toBe(0);
    expect(
      await expireDestinationIntents(
        db,
        env,
        new Date(AT.getTime() + 31 * MINUTE),
      ),
    ).toBe(2);
    expect((await intent(reviewed)).state).toBe('expired');
    expect(await cleanupFor(reviewed)).toMatchObject({ state: 'pending' });
  });
});

describe('Linear teams', () => {
  const organization = { id: 'org-1', name: 'Northwind' };
  const page = (
    teams: { id: string; name: string }[],
    next: string | null,
  ): LinearTeamsPage => ({ organization, teams, next });
  const discover = (
    intentId: string,
    listTeams: (
      authorization: string,
      after: string | null,
    ) => Promise<LinearTeamsPage>,
    overrides: {
      more?: boolean;
      now?: Date;
      clock?: () => Date;
      authorize?: typeof allow;
    } = {},
  ) =>
    discoverLinearTeams(
      db,
      KEY,
      {
        intentId,
        projectId,
        workspaceId: DEFAULT_WORKSPACE_ID,
        actorId,
        sessionId,
        selectedWorkspaceId: DEFAULT_WORKSPACE_ID,
        redirectUriFor: () => REDIRECT,
        clock: overrides.clock ?? (() => overrides.now ?? AT),
        more: overrides.more ?? false,
        authorize: overrides.authorize ?? allow,
      },
      listTeams,
    );
  const linear = (overrides: { teamId?: string; now?: Date } = {}) => ({
    providers: ['slack', 'discord', 'linear'] as const,
    ...overrides,
  });

  it('reads pages with the staged Bearer token and appends Load more', async () => {
    const id = await staged('linear');
    const calls: [string, string | null][] = [];
    const listTeams = (authorization: string, after: string | null) => {
      calls.push([authorization, after]);
      return Promise.resolve(
        after === null
          ? page([{ id: 'team-1', name: 'Payments' }], 'cursor-1')
          : page([{ id: 'team-2', name: 'Growth' }], null),
      );
    };
    expect(await discover(id, listTeams)).toEqual({
      status: 'ok',
      organizationName: 'Northwind',
      teams: [{ id: 'team-1', name: 'Payments' }],
      more: true,
    });
    expect(await discover(id, listTeams, { more: true })).toMatchObject({
      status: 'ok',
      teams: [
        { id: 'team-1', name: 'Payments' },
        { id: 'team-2', name: 'Growth' },
      ],
      more: false,
    });
    expect(await discover(id, listTeams, { more: true })).toEqual({
      status: 'complete',
    });
    expect(calls).toEqual([
      ['Bearer invented-access', null],
      ['Bearer invented-access', 'cursor-1'],
    ]);
  });

  it('keeps the staged grant when the lookup fails, so it can be retried', async () => {
    const id = await staged('linear');
    const before = (await intent(id)).payload;
    await expect(
      discover(id, () => Promise.reject(new Error('partial GraphQL error'))),
    ).rejects.toThrow();
    expect((await intent(id)).payload).toBe(before);
    expect(
      await discover(id, () => Promise.resolve(page([], null))),
    ).toMatchObject({ status: 'ok', teams: [] });
  });

  it('discards a lookup that loses to cancel or an app change', async () => {
    const cancelled = await staged('linear');
    expect(
      await discover(cancelled, async () => {
        await db
          .update(oauthIntents)
          .set({ state: 'cancelled' })
          .where(eq(oauthIntents.id, cancelled));
        return page([{ id: 'team-1', name: 'Payments' }], null);
      }),
    ).toEqual({ status: 'missing' });
    const changed = await staged('linear');
    expect(
      await discover(changed, async () => {
        await db
          .update(oauthApplications)
          .set({ revision: 2 })
          .where(eq(oauthApplications.provider, 'linear'));
        return page([{ id: 'team-1', name: 'Payments' }], null);
      }),
    ).toEqual({ status: 'unavailable' });
    expect(openOAuthIntent(await intent(changed), KEY)?.staged).toMatchObject({
      teams: null,
    });
  });

  it('refuses Load more from another organization', async () => {
    const id = await staged('linear');
    await discover(id, () =>
      Promise.resolve(page([{ id: 'team-1', name: 'Payments' }], 'cursor-1')),
    );
    expect(
      await discover(
        id,
        () =>
          Promise.resolve({
            organization: { id: 'org-2', name: 'Elsewhere' },
            teams: [{ id: 'team-9', name: 'Other' }],
            next: null,
          }),
        { more: true },
      ),
    ).toEqual({ status: 'changed' });
  });

  it('never calls Linear for an expired staged token or without live authority', async () => {
    const id = await staged('linear', {
      provider: 'linear',
      accessToken: 'invented-access',
      refreshToken: 'invented-refresh',
      scopes: ['read', 'issues:create'],
      teams: null,
      accessExpiresAt: new Date(AT.getTime() + 10 * MINUTE).toISOString(),
    });
    const never = () => Promise.reject(new Error('must not be called'));
    expect(
      await discover(id, never, { now: new Date(AT.getTime() + 15 * MINUTE) }),
    ).toEqual({ status: 'expired' });
    expect(
      await discover(id, never, { authorize: () => Promise.resolve(false) }),
    ).toEqual({ status: 'unavailable' });
  });

  it('discards a held lookup that outlives the review or the staged token', async () => {
    const shortToken = {
      provider: 'linear' as const,
      accessToken: 'invented-access',
      refreshToken: 'invented-refresh',
      scopes: ['read', 'issues:create'],
      teams: null,
      accessExpiresAt: new Date(AT.getTime() + 10 * MINUTE).toISOString(),
    };
    for (const [stagedAs, crossed, status] of [
      [STAGED.linear, 31 * MINUTE, 'missing'],
      [shortToken, 11 * MINUTE, 'expired'],
    ] as const) {
      const id = await staged('linear', stagedAs);
      const before = (await intent(id)).payload;
      let now = AT;
      expect(
        await discover(
          id,
          () => {
            now = new Date(AT.getTime() + crossed);
            return Promise.resolve(
              page([{ id: 'team-1', name: 'Payments' }], null),
            );
          },
          { clock: () => now },
        ),
      ).toEqual({ status });
      expect((await intent(id)).payload).toBe(before);
    }
  });

  it('shows the stored list on review and marks it stale after the selection window', async () => {
    const id = await staged('linear');
    await discover(id, () =>
      Promise.resolve(page([{ id: 'team-1', name: 'Payments' }], 'cursor-1')),
    );
    const read = (now: Date) =>
      readStagedConnect(db, env, {
        intentId: id,
        projectId,
        actorId,
        sessionId,
        now,
      });
    expect(await read(AT)).toMatchObject({
      account: 'Northwind',
      target: '',
      linearTeams: {
        teams: [{ id: 'team-1', name: 'Payments' }],
        more: true,
        fresh: true,
      },
    });
    expect(
      (await read(new Date(AT.getTime() + LINEAR_TEAM_SELECTION_MAX_AGE_MS)))
        ?.linearTeams?.fresh,
    ).toBe(false);
    expect(JSON.stringify(await read(AT))).not.toContain('invented-access');
  });

  it('refuses Save with a fresh list but an expired staged token', async () => {
    const id = await staged('linear', {
      provider: 'linear',
      accessToken: 'invented-access',
      refreshToken: 'invented-refresh',
      scopes: ['read', 'issues:create'],
      teams: null,
      accessExpiresAt: new Date(AT.getTime() + 2 * MINUTE).toISOString(),
    });
    await discover(id, () =>
      Promise.resolve(page([{ id: 'team-1', name: 'Payments' }], null)),
    );
    expect(
      await consume(
        id,
        linear({ teamId: 'team-1', now: new Date(AT.getTime() + 3 * MINUTE) }),
      ),
    ).toEqual({ status: 'expired' });
    expect(await db.select().from(destinationConnections)).toEqual([]);
    expect((await intent(id)).state).toBe('staged');
  });

  it('activates only a team from the sealed list, while the list is fresh', async () => {
    const id = await staged('linear');
    expect(await consume(id, linear({ teamId: 'team-1' }))).toEqual({
      status: 'stale',
    });
    await discover(id, () =>
      Promise.resolve(page([{ id: 'team-1', name: 'Payments' }], null)),
    );
    expect(await consume(id, linear({ teamId: 'team-forged' }))).toEqual({
      status: 'changed',
    });
    expect(
      await consume(
        id,
        linear({
          teamId: 'team-1',
          now: new Date(AT.getTime() + LINEAR_TEAM_SELECTION_MAX_AGE_MS),
        }),
      ),
    ).toEqual({ status: 'stale' });
    expect(await consume(id, { teamId: 'team-1' })).toEqual({
      status: 'unsupported',
    });
    const outcome = await consume(id, linear({ teamId: 'team-1' }));
    if (outcome.status !== 'consumed') throw new Error(outcome.status);
    expect(outcome.output).toEqual({
      kind: 'linear',
      teamId: 'team-1',
      connectionId: outcome.connectionId,
    });
    const [connection] = await db.select().from(destinationConnections);
    if (connection === undefined) throw new Error('no connection');
    const { credentials } = connection;
    if (credentials === null) throw new Error('no credentials');
    expect(connection).toMatchObject({
      provider: 'linear',
      state: 'active',
      generation: 1,
      revision: 1,
      refreshState: 'idle',
      previousCredentials: null,
      accessExpiresAt: new Date('2026-10-21T10:00:00.000Z'),
    });
    expect(
      JSON.parse(
        decryptBound(
          credentials,
          KEY,
          destinationCredentialsContext(
            DESTINATION_CREDENTIALS_PURPOSE,
            DEFAULT_WORKSPACE_ID,
            projectId,
            connection.id,
            1,
          ),
        ),
      ),
    ).toEqual({
      version: 1,
      accessToken: 'invented-access',
      refreshToken: 'invented-refresh',
      scopes: ['read', 'issues:create'],
    });
    expect(
      JSON.parse(
        decryptBound(
          connection.details,
          KEY,
          destinationDetailsContext(
            DEFAULT_WORKSPACE_ID,
            projectId,
            'linear',
            connection.id,
          ),
        ),
      ),
    ).toEqual({
      version: 1,
      provider: 'linear',
      organizationId: 'org-1',
      organizationName: 'Northwind',
      teamId: 'team-1',
      teamName: 'Payments',
    });
    expect(openOAuthIntent(await intent(id), KEY)?.staged).toBeNull();
  });
});
