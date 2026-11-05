import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_WORKSPACE_ID, OAUTH_PENDING_MAX } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  oauthApplications,
  oauthIntents,
  projects,
  providerCleanup,
  securityEvents,
  sessions,
  users,
} from '../src/db/schema.ts';
import { claimDestinationCallback } from '../src/oauth/claimDestinationCallback.ts';
import { finishDestinationExchange } from '../src/oauth/finishDestinationExchange.ts';
import { openOAuthIntent } from '../src/oauth/openOAuthIntent.ts';
import { pruneRetainedGrants } from '../src/oauth/pruneRetainedGrants.ts';
import { saveOAuthApplication } from '../src/oauth/saveOAuthApplication.ts';
import { startDestinationConnect } from '../src/oauth/startDestinationConnect.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import type { ConnectClaim, OAuthProvider } from '../src/types.ts';

const AT = new Date('2026-10-20T10:00:00Z');
const MINUTE = 60_000;
const KEY = randomBytes(32).toString('base64');
const env = testEnv({ ENCRYPTION_KEY: KEY });
const REDIRECT =
  'https://listen.example.test/api/destinations/oauth/slack/callback';
const allow = () => Promise.resolve(true);

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let actorId: string;
let sessionId: string;
let otherSessionId: string;
let projectId: string;

async function application(provider: OAuthProvider, enabled = true) {
  await saveOAuthApplication(
    db,
    env,
    {
      provider,
      applicationId: null,
      revision: null,
      clientId: `${provider}-invented-client`,
      clientSecret: `${provider}-invented-secret`,
      enabled,
    },
    { acknowledged: false, actorUserId: actorId, now: AT, authorize: allow },
  );
}

async function replaceSlackApp() {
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
      clientId: 'slack-replacement-client',
      clientSecret: 'slack-replacement-secret',
      enabled: true,
    },
    { acknowledged: true, actorUserId: actorId, now: AT, authorize: allow },
  );
}

function start(provider: OAuthProvider = 'slack', now = AT) {
  return startDestinationConnect(db, env, {
    provider,
    projectId,
    actorId,
    sessionId,
    redirectUri: REDIRECT,
    now,
    authorize: allow,
  });
}

async function started(provider: OAuthProvider = 'slack') {
  const outcome = await start(provider);
  if (outcome.status !== 'started') throw new Error(outcome.status);
  const url = new URL(outcome.url);
  return { url, state: url.searchParams.get('state') ?? '' };
}

function claim(
  state: string,
  overrides: Partial<Parameters<typeof claimDestinationCallback>[2]> = {},
) {
  return claimDestinationCallback(db, env, {
    provider: 'slack',
    state,
    actorId,
    sessionId,
    issuer: null,
    redirectUri: REDIRECT,
    selectedWorkspaceId: DEFAULT_WORKSPACE_ID,
    denied: false,
    now: AT,
    authorize: allow,
    ...overrides,
  });
}

async function claimed(
  provider: OAuthProvider = 'slack',
): Promise<ConnectClaim> {
  const { state } = await started(provider);
  const outcome = await claim(state, {
    provider,
    issuer: provider === 'discord' ? 'https://discord.com' : null,
  });
  if (outcome.status !== 'claimed') throw new Error(outcome.status);
  return outcome.claim;
}

async function intentState() {
  return (
    await db.select({ state: oauthIntents.state }).from(oauthIntents)
  ).map((row) => row.state);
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
  if (user === undefined) throw new Error('no user');
  actorId = user.id;
  const rows = await db
    .insert(sessions)
    .values(
      ['one', 'two'].map((name) => ({
        tokenDigest: `invented-${name}`,
        userId: actorId,
        expiresAt: new Date(AT.getTime() + 60 * MINUTE),
      })),
    )
    .returning({ id: sessions.id });
  sessionId = rows[0]?.id ?? '';
  otherSessionId = rows[1]?.id ?? '';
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
  await db.delete(securityEvents);
  await db.delete(oauthIntents);
  await db.delete(oauthApplications);
  await application('slack');
  await application('discord');
  await application('linear');
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('startDestinationConnect', () => {
  it('builds the provider URL and stores only a digest of the state', async () => {
    const { url, state } = await started();
    expect(url.origin + url.pathname).toBe(
      'https://slack.com/oauth/v2/authorize',
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'slack-invented-client',
      redirect_uri: REDIRECT,
      scope: 'incoming-webhook',
    });
    expect(url.searchParams.has('code_challenge')).toBe(false);
    const [row] = await db.select().from(oauthIntents);
    expect(row?.stateDigest).toBe(
      createHash('sha256').update(state).digest('hex'),
    );
    expect(JSON.stringify(row)).not.toContain(state);
    expect(row?.expiresAt.getTime()).toBe(AT.getTime() + 10 * MINUTE);
  });

  it('sends an S256 challenge for Linear and keeps the verifier sealed', async () => {
    const { url } = await started('linear');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const [row] = await db.select().from(oauthIntents);
    if (row === undefined) throw new Error('no intent');
    const verifier = openOAuthIntent(row, KEY)?.verifier ?? '';
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(verifier).digest('base64url'),
    );
    expect(row.payload).not.toContain(verifier);
  });

  it('is unavailable when the provider app is turned off or missing', async () => {
    await db.delete(oauthApplications);
    expect(await start()).toEqual({ status: 'unavailable' });
    await application('slack', false);
    expect(await start()).toEqual({ status: 'unavailable' });
  });

  it('writes nothing when authority is gone inside the transaction', async () => {
    expect(
      await startDestinationConnect(db, env, {
        provider: 'slack',
        projectId,
        actorId,
        sessionId,
        redirectUri: REDIRECT,
        now: AT,
        authorize: () => Promise.resolve(false),
      }),
    ).toEqual({ status: 'refused' });
    expect(await intentState()).toEqual([]);
  });

  it('admits exactly the limit when starts race', async () => {
    const outcomes = await Promise.all(
      Array.from({ length: OAUTH_PENDING_MAX + 3 }, () => start()),
    );
    expect(
      outcomes.filter((outcome) => outcome.status === 'started'),
    ).toHaveLength(OAUTH_PENDING_MAX);
    expect(
      outcomes.filter((outcome) => outcome.status === 'busy'),
    ).toHaveLength(3);
  });

  it('counts open attempts across app versions of the same provider', async () => {
    for (let index = 0; index < OAUTH_PENDING_MAX; index += 1) await started();
    await replaceSlackApp();
    expect(await start()).toEqual({ status: 'busy' });
  });

  it('limits open attempts per person, project and app', async () => {
    for (let index = 0; index < OAUTH_PENDING_MAX; index += 1) await started();
    expect(await start()).toEqual({ status: 'busy' });
    expect(
      (await start('slack', new Date(AT.getTime() + 11 * MINUTE))).status,
    ).toBe('started');
  });
});

describe('claimDestinationCallback', () => {
  it('claims once for the same person and session, with the app secrets', async () => {
    const { state } = await started();
    const outcome = await claim(state);
    expect(outcome).toMatchObject({
      status: 'claimed',
      claim: {
        provider: 'slack',
        projectId,
        workspaceId: DEFAULT_WORKSPACE_ID,
        redirectUri: REDIRECT,
        clientSecret: 'slack-invented-secret',
      },
    });
    expect(await intentState()).toEqual(['exchanging']);
    expect(await claim(state)).toEqual({ status: 'refused' });
  });

  it('refuses another session or an unknown state without touching the attempt', async () => {
    const { state } = await started();
    expect(await claim(state, { sessionId: otherSessionId })).toEqual({
      status: 'refused',
    });
    expect(await claim(randomUUID())).toEqual({ status: 'refused' });
    expect(await claim(state, { provider: 'linear' })).toEqual({
      status: 'refused',
    });
    expect(await intentState()).toEqual(['pending']);
  });

  it('expires an old attempt', async () => {
    const { state } = await started();
    expect(
      await claim(state, { now: new Date(AT.getTime() + 10 * MINUTE) }),
    ).toEqual({ status: 'expired' });
    expect(await intentState()).toEqual(['expired']);
  });

  it('fails a Discord return without the Discord issuer before any exchange', async () => {
    for (const issuer of [null, 'https://evil.example.test']) {
      const { state } = await started('discord');
      expect(await claim(state, { provider: 'discord', issuer })).toEqual({
        status: 'failed',
      });
    }
    expect(await intentState()).toEqual(['failed', 'failed']);
  });

  it('records a denied consent as cancelled', async () => {
    const { state } = await started();
    expect(await claim(state, { denied: true })).toEqual({
      status: 'denied',
      projectId,
    });
    expect(await intentState()).toEqual(['cancelled']);
  });

  it('fails a return to a different callback address, workspace selection or replaced app', async () => {
    const moved = await started();
    expect(
      await claim(moved.state, {
        redirectUri:
          'https://elsewhere.example.test/api/destinations/oauth/slack/callback',
      }),
    ).toEqual({ status: 'refused' });
    const switched = await started();
    expect(
      await claim(switched.state, { selectedWorkspaceId: randomUUID() }),
    ).toEqual({ status: 'refused' });
    const replaced = await started();
    await replaceSlackApp();
    expect(await claim(replaced.state)).toEqual({ status: 'failed' });
    expect(await intentState()).toEqual(['failed', 'failed', 'failed']);
  });

  it('fails when authority is gone or the app changed since the start', async () => {
    const first = await started();
    expect(
      await claim(first.state, { authorize: () => Promise.resolve(false) }),
    ).toEqual({ status: 'refused' });
    const second = await started();
    await db
      .update(oauthApplications)
      .set({ revision: 2 })
      .where(eq(oauthApplications.provider, 'slack'));
    expect(await claim(second.state)).toEqual({ status: 'failed' });
    expect(await intentState()).toEqual(['failed', 'failed']);
  });
});

describe('finishDestinationExchange', () => {
  const staged = {
    provider: 'slack' as const,
    webhookUrl: 'https://hooks.slack.com/services/T1/B1/invented',
    channelId: 'C1',
    channelName: '#zuripay-alerts',
    teamId: 'T1',
    teamName: 'Northwind HQ',
    configurationUrl: null,
  };

  it('stages a result only for the claim that owns the exchange', async () => {
    const owned = await claimed();
    expect(
      await finishDestinationExchange(db, env, {
        intentId: owned.intentId,
        executionToken: randomUUID(),
        result: { kind: 'staged', staged },
        now: AT,
      }),
    ).toBe('lost');
    expect(
      await finishDestinationExchange(db, env, {
        intentId: owned.intentId,
        executionToken: owned.executionToken,
        result: { kind: 'staged', staged },
        now: AT,
      }),
    ).toBe('staged');
    const [row] = await db.select().from(oauthIntents);
    if (row === undefined) throw new Error('no intent');
    expect(row).toMatchObject({ state: 'staged', executionToken: null });
    expect(row.stagedExpiresAt?.getTime()).toBe(AT.getTime() + 30 * MINUTE);
    expect(row.payload).not.toContain('hooks.slack.com');
    expect(openOAuthIntent(row, KEY)?.staged).toEqual(staged);
  });

  it('keeps the owner on an uncertain result and clears it on a rejection', async () => {
    const uncertain = await claimed();
    await finishDestinationExchange(db, env, {
      intentId: uncertain.intentId,
      executionToken: uncertain.executionToken,
      result: { kind: 'uncertain' },
      now: AT,
    });
    const rejected = await claimed();
    await finishDestinationExchange(db, env, {
      intentId: rejected.intentId,
      executionToken: rejected.executionToken,
      result: { kind: 'rejected' },
      now: AT,
    });
    const rows = await db
      .select({
        id: oauthIntents.id,
        state: oauthIntents.state,
        token: oauthIntents.executionToken,
      })
      .from(oauthIntents);
    expect(rows.find((row) => row.id === uncertain.intentId)).toMatchObject({
      state: 'uncertain',
      token: uncertain.executionToken,
    });
    expect(rows.find((row) => row.id === rejected.intentId)).toMatchObject({
      state: 'failed',
      token: null,
    });
  });
});

describe('retained Linear grants', () => {
  const grant = {
    provider: 'linear' as const,
    accessToken: 'invented-access',
    refreshToken: 'invented-refresh',
    accessExpiresAt: new Date(AT.getTime() + 10 * MINUTE).toISOString(),
    scopes: ['read', 'issues:create'],
    teams: null,
  };

  async function retainedRow() {
    const [row] = await db.select().from(oauthIntents);
    if (row === undefined) throw new Error('no intent');
    return row;
  }

  it('keeps a known Linear grant sealed on an uncertain intent when it could not be staged', async () => {
    const owned = await claimed('linear');
    expect(
      await finishDestinationExchange(db, env, {
        intentId: owned.intentId,
        executionToken: owned.executionToken,
        result: { kind: 'unstored', staged: grant },
        now: AT,
      }),
    ).toBe('uncertain');
    const row = await retainedRow();
    expect(row).toMatchObject({
      state: 'uncertain',
      executionToken: owned.executionToken,
      grantDisposeAfter: new Date(AT.getTime() + 30 * 24 * 60 * MINUTE),
    });
    expect(row.payload).not.toContain('invented-access');
    expect(openOAuthIntent(row, KEY)).toMatchObject({
      verifier: null,
      staged: grant,
    });
    expect(await db.select().from(providerCleanup)).toEqual([]);
  });

  it('keeps a known Linear grant when the intent payload cannot be opened, and never offers review', async () => {
    const owned = await claimed('linear');
    await db
      .update(oauthIntents)
      .set({ payload: 'v2.invented.unreadable.payload' })
      .where(eq(oauthIntents.id, owned.intentId));
    expect(
      await finishDestinationExchange(db, env, {
        intentId: owned.intentId,
        executionToken: owned.executionToken,
        result: { kind: 'staged', staged: grant },
        now: AT,
      }),
    ).toBe('uncertain');
    const row = await retainedRow();
    expect(row.state).toBe('uncertain');
    expect(openOAuthIntent(row, KEY)?.staged).toEqual(grant);
  });

  it('records nothing for an unknown Linear outcome', async () => {
    const owned = await claimed('linear');
    expect(
      await finishDestinationExchange(db, env, {
        intentId: owned.intentId,
        executionToken: owned.executionToken,
        result: { kind: 'uncertain' },
        now: AT,
      }),
    ).toBe('uncertain');
    expect((await retainedRow()).grantDisposeAfter).toBeNull();
    expect(await db.select().from(providerCleanup)).toEqual([]);
  });

  it('disposes a retained grant once due and audits it', async () => {
    const owned = await claimed('linear');
    await finishDestinationExchange(db, env, {
      intentId: owned.intentId,
      executionToken: owned.executionToken,
      result: { kind: 'unstored', staged: grant },
      now: AT,
    });
    expect(await pruneRetainedGrants(db, env)).toBe(0);
    await db
      .update(oauthIntents)
      .set({ grantDisposeAfter: new Date(Date.now() - 1000) });
    expect(await pruneRetainedGrants(db, env)).toBe(1);
    const row = await retainedRow();
    expect(row).toMatchObject({ state: 'uncertain', grantDisposeAfter: null });
    expect(openOAuthIntent(row, KEY)?.staged).toBeNull();
    expect(
      await db
        .select({ operation: securityEvents.operation })
        .from(securityEvents)
        .where(
          eq(securityEvents.operation, 'destination.connect-grant-disposed'),
        ),
    ).toHaveLength(1);
  });
});
