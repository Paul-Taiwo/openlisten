import { randomBytes, randomUUID } from 'node:crypto';

import {
  ACCOUNT_SESSION_MS,
  createAccounts,
  createDb,
  createRedis,
  decryptBound,
  encryptBound,
  loadBootstrapConfig,
  openOAuthIntent,
  routeContext,
  runMigrations,
  saveOAuthApplication,
  schema,
  sealSettings,
  startDestinationConnect,
  type workspaceFetch,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { eq } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { accountDigest } from '../../../packages/core/src/accounts/accountDigest.ts';
import { oauthStateDigest } from '../../../packages/core/src/oauth/oauthStateDigest.ts';
import { oauthIntentContext } from '../../../packages/core/src/crypto/oauthIntentContext.ts';
import { SESSION_COOKIE, WORKSPACE_COOKIE } from '../lib/constants.ts';
import { activateConnectAction } from '../lib/oauth/actions/activateConnectAction.ts';
import { callbackUrl } from '../lib/oauth/callbackUrl.ts';
import { destinationCallback } from '../lib/oauth/destinationCallback.ts';

const { jar, rollout, mockAccounts, mockTransport, mockLog } = vi.hoisted(
  () => ({
    jar: new Map<string, string>(),
    rollout: { enabled: false },
    mockAccounts: vi.fn(),
    mockTransport: vi.fn<typeof workspaceFetch>(),
    mockLog: vi.fn(),
  }),
);
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => {
        const value = jar.get(name);
        return value === undefined ? undefined : { value };
      },
    }),
  headers: () =>
    Promise.resolve(new Headers({ origin: 'https://oauth-m8.example.test' })),
}));
vi.mock('../../../packages/core/src/accounts/tenancyEnabled.ts', () => ({
  tenancyEnabled: () => rollout.enabled,
}));
vi.mock('@openlisten/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/core')>()),
  workspaceFetch: mockTransport,
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: () => db }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => config,
}));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ error: mockLog, info: vi.fn(), warn: vi.fn() }),
}));

const APP_URL = 'https://oauth-m8.example.test';
const KEY = randomBytes(32).toString('base64');
const env = testEnv({ APP_URL, ENCRYPTION_KEY: KEY });
const config = loadBootstrapConfig(env);
const redis = createRedis(config.REDIS_URL);
const namespace = `test:m8-web-oauth:${randomUUID()}`;
const ROUTE = { name: 'Invented alerts', match: {}, briefs: false };
const MODES = [
  { name: 'before rollout', enabled: false },
  { name: 'ordinary owner after rollout', enabled: true },
];
const {
  users,
  sessions,
  memberships,
  workspaces,
  workspaceSettings,
  projects,
  oauthApplications,
  oauthIntents,
  destinationConnections,
  routes,
  providerCleanup,
  securityEvents,
} = schema;

interface Browser {
  userId: string;
  sessionId: string;
  token: string;
}
interface Place {
  workspaceId: string;
  projectId: string;
  name: string;
  webhook: string;
}
interface Started {
  state: string;
  intent: typeof oauthIntents.$inferSelect;
}
let db: ReturnType<typeof createDb>;
let dispose = () => Promise.resolve();
let owner: Browser;
let anotherSession: Browser;
let anotherActor: Browser;
let a: Place;
let b: Place;

async function browser(userId = randomUUID()): Promise<Browser> {
  const token = randomBytes(32).toString('base64url');
  const sessionId = randomUUID();
  await db.insert(sessions).values({
    id: sessionId,
    userId,
    tokenDigest: accountDigest(token),
    expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
  });
  return { userId, sessionId, token };
}

async function place(name: string): Promise<Place> {
  const workspaceId = randomUUID();
  const projectId = randomUUID();
  await db.insert(workspaces).values({ id: workspaceId, name });
  await db.insert(workspaceSettings).values({
    workspaceId,
    value: sealSettings({}, KEY, workspaceId),
    options: {},
    revision: 1,
    updatedAt: new Date(),
  });
  await db.insert(projects).values({
    id: projectId,
    workspaceId,
    name,
    description: `${name} invented project`,
    draft: false,
  });
  return {
    workspaceId,
    projectId,
    name,
    webhook: `https://hooks.slack.com/services/${name}/B1/invented`,
  };
}

function selectBrowser(person: Browser, selected: Place) {
  jar.set(SESSION_COOKIE, person.token);
  jar.set(WORKSPACE_COOKIE, selected.workspaceId);
}

async function mode(enabled: boolean) {
  rollout.enabled = enabled;
  await db.update(users).set({ superAdmin: !enabled });
}

async function application() {
  const [current] = await db
    .select()
    .from(oauthApplications)
    .where(eq(oauthApplications.isCurrent, true));
  expect(
    await saveOAuthApplication(
      db,
      env,
      {
        provider: 'slack',
        applicationId: current?.id ?? null,
        revision: current?.revision ?? null,
        clientId: current === undefined ? 'invented-first' : 'invented-next',
        clientSecret: 'invented-app-secret',
        enabled: true,
      },
      {
        acknowledged: true,
        actorUserId: owner.userId,
        now: new Date(),
        authorize: () => Promise.resolve(true),
      },
    ),
  ).toBe('ok');
}

async function start(place: Place): Promise<Started> {
  const redirectUri = callbackUrl('slack', APP_URL);
  if (redirectUri === null) throw new Error('Missing test callback URL');
  const started = await startDestinationConnect(db, env, {
    provider: 'slack',
    projectId: place.projectId,
    actorId: owner.userId,
    sessionId: owner.sessionId,
    redirectUri,
    now: new Date(),
    authorize: () => Promise.resolve(true),
  });
  if (started.status !== 'started') throw new Error(started.status);
  const state = new URL(started.url).searchParams.get('state');
  if (state === null) throw new Error('Missing generated state');
  const [intent] = await db
    .select()
    .from(oauthIntents)
    .where(eq(oauthIntents.stateDigest, oauthStateDigest(state)));
  if (intent === undefined) throw new Error('Missing started intent');
  return { state, intent };
}

const callback = (state: string) =>
  destinationCallback(
    `${APP_URL}/api/destinations/oauth/slack/callback?state=${state}&code=invented-code`,
    'slack',
  );

async function intent(id: string) {
  const [row] = await db
    .select()
    .from(oauthIntents)
    .where(eq(oauthIntents.id, id));
  if (row === undefined) throw new Error('Missing intent');
  return row;
}

async function stage(place: Place): Promise<Started> {
  const started = await start(place);
  selectBrowser(owner, place);
  expect(await callback(started.state)).toBe(
    `/settings/connect?project=${place.projectId}&intent=${started.intent.id}`,
  );
  return { ...started, intent: await intent(started.intent.id) };
}

async function snapshot() {
  return {
    intents: await db.select().from(oauthIntents).orderBy(oauthIntents.id),
    connections: await db
      .select()
      .from(destinationConnections)
      .orderBy(destinationConnections.id),
    routes: await db.select().from(routes).orderBy(routes.id),
    cleanup: await db
      .select()
      .from(providerCleanup)
      .orderBy(providerCleanup.id),
    audits: await db.select().from(securityEvents).orderBy(securityEvents.id),
  };
}

async function activate(place: Place, staged: Started) {
  return activateConnectAction(place.projectId, staged.intent.id, null, ROUTE);
}

async function saved(place: Place, staged: Started) {
  const [row] = await db
    .select()
    .from(routes)
    .where(eq(routes.id, staged.intent.routeId));
  if (row === undefined) throw new Error('Missing saved route');
  expect(row.projectId).toBe(place.projectId);
  expect(row.connectionId).not.toBeNull();
  expect(
    JSON.parse(
      decryptBound(
        row.outputConfig,
        KEY,
        routeContext(place.workspaceId, row.id),
      ),
    ),
  ).toEqual({ kind: 'slack', webhookUrl: place.webhook });
}

beforeAll(async () => {
  const scratch = await createTestDatabase();
  dispose = scratch.drop;
  await runMigrations(scratch.url);
  db = createDb(scratch.url);
  dispose = async () => {
    try {
      await db.$client.end();
    } finally {
      await scratch.drop();
    }
  };
  await initializeSettings(db, env);
  const first = randomUUID();
  const second = randomUUID();
  await db.insert(users).values(
    [first, second].map((id) => ({
      id,
      email: `${id}@example.test`,
      passwordHash: 'invented-unused-password-hash',
      passwordChangedAt: new Date(Date.now() - 60_000),
      superAdmin: true,
    })),
  );
  owner = await browser(first);
  anotherSession = await browser(first);
  anotherActor = await browser(second);
  a = await place('Alpha');
  b = await place('Bravo');
  mockAccounts.mockReturnValue(
    createAccounts({ db, redis, namespace, now: () => new Date() }),
  );
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  vi.stubEnv('APP_URL', APP_URL);
});

beforeEach(async () => {
  vi.clearAllMocks();
  await db.delete(routes);
  await db.delete(providerCleanup);
  await db.delete(destinationConnections);
  await db.delete(oauthIntents);
  await db.delete(oauthApplications);
  await db.delete(securityEvents);
  await db.delete(memberships);
  await db.insert(memberships).values(
    [owner, anotherActor].flatMap(({ userId }) =>
      [a, b].map(({ workspaceId }) => ({
        workspaceId,
        userId,
        role: 'owner' as const,
      })),
    ),
  );
  await db.update(sessions).set({ revokedAt: null });
  await application();
  mockTransport.mockImplementation((connection, workspaceId) => {
    const place = workspaceId === a.workspaceId ? a : b;
    return vi.fn(() =>
      Promise.resolve(
        Response.json({
          ok: true,
          scope: 'incoming-webhook',
          team: { id: place.name, name: `${place.name} invented team` },
          incoming_webhook: {
            channel: `#${place.name}`,
            channel_id: `C-${place.name}`,
            configuration_url: `https://${place.name.toLowerCase()}.slack.com/services/B1`,
            url: place.webhook,
          },
        }),
      ),
    );
  });
  selectBrowser(owner, a);
});

afterEach(() => {
  expect(mockLog).not.toHaveBeenCalled();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  try {
    const keys = await redis.keys(`${namespace}:*`);
    if (keys.length > 0) await redis.del(...keys);
  } finally {
    try {
      await redis.quit();
    } finally {
      await dispose();
    }
  }
});

describe.each(MODES)('OAuth workspace binding $name', ({ enabled }) => {
  beforeEach(async () => mode(enabled));

  it.each(['another session', 'another actor'])(
    'refuses a callback from %s without consuming either workspace intent',
    async (substitution) => {
      const alpha = await start(a);
      const bravo = await start(b);
      const before = await snapshot();
      selectBrowser(
        substitution === 'another session' ? anotherSession : anotherActor,
        a,
      );
      const refused = await callback(alpha.state);
      expect(refused).toBe(
        await callback(randomBytes(32).toString('base64url')),
      );
      expect(await snapshot()).toEqual(before);
      expect(mockTransport).not.toHaveBeenCalled();
      selectBrowser(owner, a);
      expect(await callback(alpha.state)).toContain('/settings/connect?');
      expect(await intent(bravo.intent.id)).toEqual(bravo.intent);
      const calls = mockTransport.mock.calls.length;
      expect(await callback(alpha.state)).toBe(refused);
      expect(mockTransport).toHaveBeenCalledTimes(calls);
      selectBrowser(owner, b);
      expect(await callback(bravo.state)).toContain('/settings/connect?');
      expect(
        mockTransport.mock.calls.map(([, workspace]) => workspace),
      ).toEqual([a.workspaceId, b.workspaceId]);
    },
  );

  it('fails only the returning intent after a workspace switch, leaving the peer usable', async () => {
    const alpha = await start(a);
    const bravo = await start(b);
    selectBrowser(owner, b);
    expect(await callback(alpha.state)).toBe(
      '/settings?section=routes&connect=refused',
    );
    expect(await intent(alpha.intent.id)).toMatchObject({
      state: 'failed',
      executionToken: null,
    });
    expect(await intent(bravo.intent.id)).toEqual(bravo.intent);
    expect(mockTransport).not.toHaveBeenCalled();
    expect(await db.select().from(providerCleanup)).toEqual([]);
    expect(await callback(bravo.state)).toContain('/settings/connect?');
    expect(mockTransport.mock.calls.map(([, workspace]) => workspace)).toEqual([
      b.workspaceId,
    ]);
  });

  it('does not retarget a staged grant through another project, browser, actor or workspace cookie', async () => {
    const alpha = await stage(a);
    const bravo = await stage(b);
    const before = await snapshot();
    selectBrowser(owner, b);
    expect(await activate(b, alpha)).toBe('missing');
    expect(await snapshot()).toEqual(before);
    selectBrowser(anotherSession, a);
    expect(await activate(a, alpha)).toBe('missing');
    expect(await snapshot()).toEqual(before);
    selectBrowser(anotherActor, a);
    expect(await activate(a, alpha)).toBe('missing');
    expect(await snapshot()).toEqual(before);
    selectBrowser(owner, b);
    expect(await activate(a, alpha)).toBe('changed');
    expect(await snapshot()).toEqual(before);
    selectBrowser(owner, a);
    expect(await activate(a, alpha)).toBe('ok');
    await saved(a, alpha);
    expect(await activate(a, alpha)).toBe('missing');
    expect(await intent(bravo.intent.id)).toEqual(bravo.intent);
    selectBrowser(owner, b);
    expect(await activate(b, bravo)).toBe('ok');
    await saved(b, bravo);
    expect(mockTransport).toHaveBeenCalledTimes(2);
  });

  it.each(['intent', 'project'])(
    'refuses staged plaintext sealed for another %s without changing the opaque evidence or peer',
    async (dimension) => {
      const alpha = await stage(a);
      const bravo = await stage(b);
      const payload = openOAuthIntent(alpha.intent, KEY);
      if (payload === null)
        throw new Error('Missing legitimate staged payload');
      await db
        .update(oauthIntents)
        .set({
          payload: encryptBound(
            JSON.stringify(payload),
            KEY,
            oauthIntentContext(
              dimension === 'intent' ? bravo.intent.id : alpha.intent.id,
              dimension === 'project' ? b.projectId : a.projectId,
            ),
          ),
        })
        .where(eq(oauthIntents.id, alpha.intent.id));
      const before = await snapshot();
      selectBrowser(owner, a);
      expect(await activate(a, alpha)).toBe('missing');
      expect(await snapshot()).toEqual(before);
      expect(mockTransport).toHaveBeenCalledTimes(2);
      selectBrowser(owner, b);
      expect(await activate(b, bravo)).toBe('ok');
      await saved(b, bravo);
    },
  );

  it('refuses an outstanding callback after app replacement but accepts a new peer flow', async () => {
    const alpha = await start(a);
    await application();
    selectBrowser(owner, a);
    expect(await callback(alpha.state)).toBe(
      '/settings?section=routes&connect=failed',
    );
    expect(mockTransport).not.toHaveBeenCalled();
    expect(await intent(alpha.intent.id)).toMatchObject({
      state: 'failed',
      executionToken: null,
    });
    const bravo = await stage(b);
    expect(bravo.intent.applicationId).not.toBe(alpha.intent.applicationId);
    expect(await activate(b, bravo)).toBe('ok');
    await saved(b, bravo);
    expect(mockTransport.mock.calls.map(([, workspace]) => workspace)).toEqual([
      b.workspaceId,
    ]);
  });

  it('refuses A activation at admission after membership removal while B can activate', async () => {
    const alpha = await stage(a);
    const bravo = await stage(b);
    await db
      .delete(memberships)
      .where(eq(memberships.workspaceId, a.workspaceId));
    const before = await snapshot();
    selectBrowser(owner, a);
    expect(await activate(a, alpha)).toBe('failed');
    expect(await snapshot()).toEqual(before);
    selectBrowser(owner, b);
    expect(await activate(b, bravo)).toBe('ok');
    await saved(b, bravo);
    expect(await intent(alpha.intent.id)).toEqual(alpha.intent);
    expect(mockTransport).toHaveBeenCalledTimes(2);
  });
});
