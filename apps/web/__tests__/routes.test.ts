import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createRedis,
  decryptBound,
  encryptBound,
  encryptSecret,
  routeContext,
  loadBootstrapConfig,
  runMigrations,
  schema,
} from '@openlisten/core';
import {
  ROUTES_PER_PROJECT_MAX,
  addRoute,
  outputConfigSchema,
  type OutputConfig,
} from '@openlisten/outputs';
import {
  createTestDatabase,
  initializeSettings,
  seedLinearRoute,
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

import {
  EMPTY_ROUTE,
  ROUTE_TESTS_KEY,
  TEST_MESSAGE_TEXT,
} from '../lib/constants.ts';
import { oauthApplicationContext } from '../../../packages/core/src/crypto/oauthApplicationContext.ts';
import { routeDraft } from '../lib/routes/routeDraft.ts';
import { routeMatch } from '../lib/routes/routeMatch.ts';
import { routeOutput } from '../lib/routes/routeOutput.ts';
import { routeStarted } from '../lib/routes/routeStarted.ts';
import { routeSummary } from '../lib/routes/routeSummary.ts';
import { getRoutes } from '../lib/routes/queries/getRoutes.ts';
import { saveRouteAction } from '../lib/routes/actions/saveRouteAction.ts';
import { saveRoutesAction } from '../lib/routes/actions/saveRoutesAction.ts';
import { testRouteAction } from '../lib/routes/actions/testRouteAction.ts';
import { saveProductAction } from '../lib/setup/saveProductAction.ts';
import type { RoutesSave } from '../lib/types.ts';
import { countingServer } from './fakes/countingServer.ts';
import { ownerContext } from './fakes/ownerContext.ts';
import type * as Constants from '../lib/constants.ts';

const {
  mockCheckLinearTeam,
  mockConfirmAdminPassword,
  mockSendDigest,
  mockServerDb,
  mockServerRedis,
} = vi.hoisted(() => ({
  mockCheckLinearTeam: vi.fn(),
  mockConfirmAdminPassword: vi.fn(),
  mockSendDigest: vi.fn(),
  mockServerDb: vi.fn(),
  mockServerRedis: vi.fn(),
}));

const { routeTestsKey } = vi.hoisted(() => ({
  routeTestsKey: `web:route-tests:test:${globalThis.crypto.randomUUID()}`,
}));
vi.mock('../lib/constants.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Constants>()),
  ROUTE_TESTS_KEY: routeTestsKey,
}));
vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionScope.ts', () => import('./fakes/actionScope.ts'));
vi.mock('../lib/auth/pageScope.ts', () => import('./fakes/pageScope.ts'));
vi.mock('../lib/auth/recheckScope.ts', () => import('./fakes/recheckScope.ts'));
vi.mock(
  '../lib/auth/liveAuthority.ts',
  () => import('./fakes/liveAuthority.ts'),
);
vi.mock('../lib/auth/stepUpGate.ts', async () => ({
  stepUpGate: (await import('./fakes/stepUpGate.ts')).fakeStepUpGate(
    mockConfirmAdminPassword,
  ),
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => loadBootstrapConfig(process.env),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverRedis.ts', () => ({
  serverRedis: mockServerRedis,
}));
const { mockWorkspaceFetch } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
}));
vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation(actual.workspaceFetch);
  return { ...actual, workspaceFetch: mockWorkspaceFetch };
});
vi.mock('@openlisten/outputs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/outputs')>()),
  checkLinearTeam: mockCheckLinearTeam,
  sendDigest: mockSendDigest,
}));

const {
  destinationConnections,
  oauthApplications,
  projects,
  providerCleanup,
  routes,
  workspaces,
} = schema;
const SLACK = {
  kind: 'slack' as const,
  webhookUrl: 'https://hooks.slack.com/services/test',
};

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let redis: ReturnType<typeof createRedis>;
let draftId: string;

function save(overrides: Partial<RoutesSave> = {}): RoutesSave {
  return {
    add: {
      name: 'Product inbox',
      output: SLACK,
      match: { minRelevance: 70 },
      briefs: true,
    },
    remove: [],
    password: 'right',
    ...overrides,
  };
}

async function saved(projectId = draftId) {
  return db.select().from(routes).where(eq(routes.projectId, projectId));
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db);
  redis = createRedis(loadBootstrapConfig().REDIS_URL);
  mockServerDb.mockReturnValue(db);
  mockServerRedis.mockReturnValue(redis);
});

beforeEach(async () => {
  vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
  await db.delete(routes);
  await db.delete(destinationConnections);
  await db.delete(oauthApplications);
  await db.delete(projects);
  await redis.del(
    ROUTE_TESTS_KEY,
    `${ROUTE_TESTS_KEY}:workspace:${ownerContext.workspaceId}`,
  );
  mockConfirmAdminPassword.mockReset();
  mockConfirmAdminPassword.mockResolvedValue(true);
  mockSendDigest.mockReset();
  mockCheckLinearTeam.mockReset();
  const draft = await saveProductAction(null, DEFAULT_WORKSPACE_ID, {
    name: 'Zuripay',
    website: 'https://zuripay.example',
    description: 'Payments for Nigerian businesses',
    xHandle: '',
  });
  if (draft.status !== 'ok') throw new Error('draft was not created');
  draftId = draft.projectId;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  const owned = await redis.keys(`${routeTestsKey}*`);
  if (owned.length > 0) await redis.del(...owned);
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

describe('saveRoutesAction', () => {
  it('needs the password to add, and writes nothing without it', async () => {
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(await saveRoutesAction(draftId, save({ password: 'wrong' }))).toBe(
      'password',
    );
    expect(await saveRoutesAction(draftId, save({ password: null }))).toBe(
      'password',
    );
    expect(await saved()).toEqual([]);
  });

  it('adds a route with its name and filters, and keeps the secret encrypted', async () => {
    expect(await saveRoutesAction(draftId, save())).toBe('ok');
    const [route] = await saved();
    expect(route).toMatchObject({
      name: 'Product inbox',
      outputType: 'slack',
      match: { minRelevance: 70 },
      briefs: true,
    });
    expect(route?.outputConfig).not.toContain('hooks.slack.com');
  });

  it('never sends the daily brief to Linear', async () => {
    await saveRoutesAction(
      draftId,
      save({
        add: {
          name: '',
          output: { kind: 'linear', apiKey: 'lin_api_test', teamId: 'team-1' },
          match: {},
          briefs: true,
        },
      }),
    );
    const [route] = await saved();
    expect(route).toMatchObject({ name: null, briefs: false });
  });

  it('removes only routes of this project, with the password', async () => {
    await saveRoutesAction(draftId, save());
    const [route] = await saved();
    if (route === undefined) throw new Error('route missing');
    const [other] = await db
      .insert(projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Other',
        description: 'd',
      })
      .returning();
    if (other === undefined) throw new Error('project missing');
    await db.insert(routes).values({
      projectId: other.id,
      match: {},
      outputType: 'slack',
      outputConfig: 'v1.x.y.z',
    });
    const [foreign] = await saved(other.id);
    if (foreign === undefined) throw new Error('route missing');
    expect(
      await saveRoutesAction(
        draftId,
        save({ add: null, remove: [route.id, foreign.id] }),
      ),
    ).toBe('ok');
    expect(await saved()).toEqual([]);
    expect(await saved(other.id)).toHaveLength(1);
  });

  it('refuses a selection with a connected destination and removes nothing', async () => {
    await saveRoutesAction(draftId, save());
    const [manual] = await saved();
    if (manual === undefined) throw new Error('route missing');
    const [app] = await db
      .insert(oauthApplications)
      .values({
        provider: 'discord',
        generation: 1,
        enabled: true,
        secrets: 'sealed',
      })
      .returning({ id: oauthApplications.id });
    if (app === undefined) throw new Error('app missing');
    const [connection] = await db
      .insert(destinationConnections)
      .values({
        projectId: draftId,
        provider: 'discord',
        applicationId: app.id,
        details: 'sealed',
      })
      .returning({ id: destinationConnections.id });
    if (connection === undefined) throw new Error('connection missing');
    const [linked] = await db
      .insert(routes)
      .values({
        projectId: draftId,
        match: {},
        outputType: 'discord',
        outputConfig: 'sealed',
        connectionId: connection.id,
      })
      .returning({ id: routes.id });
    if (linked === undefined) throw new Error('route missing');
    expect(
      await saveRoutesAction(
        draftId,
        save({ add: null, remove: [manual.id, linked.id] }),
      ),
    ).toBe('connected');
    expect((await saved()).map(({ id }) => id).sort()).toEqual(
      [manual.id, linked.id].sort(),
    );
    expect(await db.select().from(providerCleanup)).toEqual([]);
  });

  it('asks nothing for a save with no change', async () => {
    expect(
      await saveRoutesAction(draftId, save({ add: null, password: null })),
    ).toBe('ok');
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
  });

  it('refuses without an encryption key, and once setup is finished', async () => {
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect(await saveRoutesAction(draftId, save())).toBe('no-key');
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    await db
      .update(projects)
      .set({ draft: false })
      .where(eq(projects.id, draftId));
    expect(await saveRoutesAction(draftId, save())).toBe('finished');
    expect(await saved()).toEqual([]);
  });
});

describe('saveRouteAction on a live project', () => {
  async function live(match: unknown = {}, output: OutputConfig = SLACK) {
    await db
      .update(projects)
      .set({ draft: false })
      .where(eq(projects.id, draftId));
    return db.transaction((tx) =>
      addRoute(tx, key(), {
        projectId: draftId,
        name: null,
        match,
        output,
        briefs: output.kind !== 'linear',
      }),
    );
  }

  function key() {
    const value = process.env.ENCRYPTION_KEY;
    if (value === undefined) throw new Error('ENCRYPTION_KEY is not stubbed');
    return value;
  }

  async function row() {
    const [route] = await saved();
    if (route === undefined) throw new Error('route is missing');
    return {
      ...route,
      output: outputConfigSchema.parse(
        JSON.parse(
          decryptBound(
            route.outputConfig,
            key(),
            routeContext(DEFAULT_WORKSPACE_ID, route.id),
          ),
        ),
      ),
    };
  }

  function update(id: string, overrides: object = {}) {
    return {
      op: 'update' as const,
      id,
      name: '',
      match: {},
      briefs: true,
      output: { kind: 'slack' as const, webhookUrl: '' },
      ...overrides,
    };
  }

  it('saves an unchanged route with no relevance floor without a password', async () => {
    const id = await live();
    expect(await saveRouteAction(draftId, update(id), null)).toBe('ok');
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
  });

  it('keeps an absent relevance floor through a name-only edit', async () => {
    const id = await live();
    expect(
      await saveRouteAction(draftId, update(id, { name: 'Inbox' }), 'right'),
    ).toBe('ok');
    expect(await row()).toMatchObject({ name: 'Inbox', match: {} });
  });

  const WEBHOOK = {
    kind: 'webhook' as const,
    url: 'https://hook.example/in',
    secret: 'w'.repeat(32),
  };
  const LINEAR = {
    kind: 'linear' as const,
    apiKey: 'lin_api_invented',
    teamId: 'team-invented',
  };

  it.each([
    {
      saved: SLACK,
      guesses: [
        { kind: 'slack' as const, webhookUrl: SLACK.webhookUrl },
        {
          kind: 'slack' as const,
          webhookUrl: 'https://hooks.slack.com/services/x',
        },
      ],
    },
    {
      saved: WEBHOOK,
      guesses: [
        { kind: 'webhook' as const, url: WEBHOOK.url, secret: '' },
        {
          kind: 'webhook' as const,
          url: 'https://hook.example/other',
          secret: '',
        },
        { kind: 'webhook' as const, url: '', secret: WEBHOOK.secret },
        { kind: 'webhook' as const, url: '', secret: 'x'.repeat(32) },
      ],
    },
    {
      saved: LINEAR,
      guesses: [
        { kind: 'linear' as const, apiKey: LINEAR.apiKey, teamId: '' },
        { kind: 'linear' as const, apiKey: 'lin_api_other', teamId: '' },
        { kind: 'linear' as const, apiKey: '', teamId: LINEAR.teamId },
        { kind: 'linear' as const, apiKey: '', teamId: 'team-other' },
      ],
    },
  ])(
    'gives the same refusal for right and wrong guesses of a saved $saved.kind destination',
    async ({ saved: output, guesses }) => {
      const id = await live({}, output);
      const before = await row();
      mockConfirmAdminPassword.mockResolvedValue(false);
      for (const guess of guesses)
        for (const password of [null, 'wrong'])
          expect(
            await saveRouteAction(
              draftId,
              update(id, { output: guess }),
              password,
            ),
          ).toBe('password');
      expect((await row()).outputConfig).toBe(before.outputConfig);
    },
  );

  it('writes nothing for a confirmed request that equals the saved route', async () => {
    const id = await live();
    const before = await row();
    expect(
      await saveRouteAction(draftId, update(id, { output: SLACK }), 'right'),
    ).toBe('ok');
    expect((await row()).outputConfig).toBe(before.outputConfig);
  });

  it('treats an explicit 0 floor as a change from no floor', async () => {
    const id = await live();
    expect(
      await saveRouteAction(
        draftId,
        update(id, { match: { minRelevance: 0 } }),
        null,
      ),
    ).toBe('ok');
    expect((await row()).match).toEqual({ minRelevance: 0 });
  });

  it('keeps the saved destination when its fields are left blank', async () => {
    const id = await live({ minRelevance: 70 });
    expect(
      await saveRouteAction(
        draftId,
        update(id, { name: 'Inbox', match: { minRelevance: 80 } }),
        'right',
      ),
    ).toBe('ok');
    expect(await row()).toMatchObject({
      output: SLACK,
      match: { minRelevance: 80 },
    });
  });

  it('needs a complete destination when the kind changes', async () => {
    const id = await live();
    const webhook = { kind: 'webhook' as const, url: 'https://hook.example/x' };
    expect(
      await saveRouteAction(draftId, update(id, { output: webhook }), 'right'),
    ).toBe('invalid');
    expect((await row()).output).toEqual(SLACK);
    expect(
      await saveRouteAction(
        draftId,
        update(id, { output: { ...webhook, secret: 's'.repeat(32) } }),
        'right',
      ),
    ).toBe('ok');
    expect((await row()).output.kind).toBe('webhook');
  });

  it('asks only for a destination change: name edits and removal use the session', async () => {
    const id = await live();
    mockConfirmAdminPassword.mockResolvedValue(false);
    const moved = {
      kind: 'slack' as const,
      webhookUrl: 'https://hooks.slack.com/services/other',
    };
    expect(
      await saveRouteAction(draftId, update(id, { output: moved }), 'wrong'),
    ).toBe('password');
    expect(
      await saveRouteAction(draftId, update(id, { output: moved }), null),
    ).toBe('password');
    expect((await row()).output).toEqual(SLACK);
    expect(
      await saveRouteAction(draftId, update(id, { name: 'Inbox' }), null),
    ).toBe('ok');
    expect((await row()).name).toBe('Inbox');
    expect(await saveRouteAction(draftId, { op: 'remove', id }, null)).toBe(
      'ok',
    );
    expect(await saved()).toHaveLength(0);
  });

  it('removes only a route of this project', async () => {
    const id = await live();
    const other = await saveProductAction(null, DEFAULT_WORKSPACE_ID, {
      name: 'Ledgerly',
      website: 'https://ledgerly.example',
      description: 'Bookkeeping',
      xHandle: '',
    });
    if (other.status !== 'ok') throw new Error('project was not created');
    await db
      .update(projects)
      .set({ draft: false })
      .where(eq(projects.id, other.projectId));
    expect(
      await saveRouteAction(other.projectId, { op: 'remove', id }, 'right'),
    ).toBe('missing');
    expect(await saveRouteAction(draftId, { op: 'remove', id }, 'right')).toBe(
      'ok',
    );
    expect(await saved()).toEqual([]);
  });

  it('refuses a draft project', async () => {
    expect(
      await saveRouteAction(
        draftId,
        {
          op: 'add',
          route: { name: '', output: SLACK, match: {}, briefs: true },
        },
        'right',
      ),
    ).toBe('failed');
    expect(await saved()).toEqual([]);
  });
});

describe('route limit', () => {
  async function fill() {
    const value = process.env.ENCRYPTION_KEY;
    if (value === undefined) throw new Error('ENCRYPTION_KEY is not stubbed');
    for (let index = 0; index < ROUTES_PER_PROJECT_MAX; index += 1)
      await db.transaction((tx) =>
        addRoute(tx, value, {
          projectId: draftId,
          match: {},
          output: SLACK,
        }),
      );
  }

  it('refuses a setup save past the limit, and accepts one that frees a place first', async () => {
    await fill();
    const [first] = await saved();
    if (first === undefined) throw new Error('no route');
    expect(await saveRoutesAction(draftId, save())).toBe('full');
    expect(await saved()).toHaveLength(ROUTES_PER_PROJECT_MAX);
    expect(await saveRoutesAction(draftId, save({ remove: [first.id] }))).toBe(
      'ok',
    );
    expect(await saved()).toHaveLength(ROUTES_PER_PROJECT_MAX);
  });

  it('refuses adding a destination to a live project past the limit', async () => {
    await db
      .update(projects)
      .set({ draft: false })
      .where(eq(projects.id, draftId));
    await fill();
    expect(
      await saveRouteAction(
        draftId,
        {
          op: 'add',
          route: { name: '', output: SLACK, match: {}, briefs: true },
        },
        'right',
      ),
    ).toBe('full');
    expect(await saved()).toHaveLength(ROUTES_PER_PROJECT_MAX);
  });
});

describe('testRouteAction', () => {
  it('sends only the fixed test text, once per window', async () => {
    mockSendDigest.mockResolvedValue(undefined);
    expect(await testRouteAction(draftId, SLACK, 'right')).toBe('ok');
    const sent = JSON.stringify(mockSendDigest.mock.calls[0]);
    expect(sent).toContain(TEST_MESSAGE_TEXT);
    expect(sent).not.toContain('Zuripay');
    expect(sent).not.toContain('Payments for Nigerian businesses');
    expect(await testRouteAction(draftId, SLACK, 'right')).toBe('busy');
  });

  it('only reads the team for Linear and reports a failure as status', async () => {
    mockCheckLinearTeam.mockResolvedValue(false);
    expect(
      await testRouteAction(
        draftId,
        { kind: 'linear', apiKey: 'lin_api_test', teamId: 'missing' },
        'right',
      ),
    ).toBe('failed');
    expect(mockSendDigest).not.toHaveBeenCalled();
  });

  it('refuses a destination the save rules would refuse', async () => {
    expect(
      await testRouteAction(
        draftId,
        { kind: 'slack', webhookUrl: 'http://insecure' },
        null,
      ),
    ).toBe('invalid');
  });
});

describe('testRouteAction for addresses the admin typed', () => {
  const webhook = {
    kind: 'webhook' as const,
    url: 'http://localhost:5678/hook',
    secret: 's'.repeat(32),
  };

  it('makes no request to a webhook without the right password', async () => {
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(await testRouteAction(draftId, webhook, null)).toBe('password');
    expect(await testRouteAction(draftId, webhook, 'wrong')).toBe('password');
    expect(mockSendDigest).not.toHaveBeenCalled();
  });

  it('refuses a malformed password before checking it or sending', async () => {
    expect(await testRouteAction(draftId, webhook, 42)).toBe('invalid');
    expect(await testRouteAction(draftId, webhook, { length: 1 })).toBe(
      'invalid',
    );
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
    expect(mockSendDigest).not.toHaveBeenCalled();
  });

  it('sends a typed webhook through the workspace delivery policy, which refuses a private one unsent', async () => {
    const server = await countingServer();
    try {
      const outputs = await vi.importActual<
        typeof import('@openlisten/outputs')
      >('@openlisten/outputs');
      mockSendDigest.mockImplementation(outputs.sendDigest);
      mockConfirmAdminPassword.mockResolvedValue(true);
      mockWorkspaceFetch.mockClear();
      expect(
        await testRouteAction(
          draftId,
          { ...webhook, url: `http://localhost:${String(server.port)}/hook` },
          'right',
        ),
      ).toBe('refused-address');
      expect(
        mockWorkspaceFetch.mock.calls.map(([, workspaceId, purpose]) => [
          workspaceId,
          purpose,
        ]),
      ).toEqual([[ownerContext.workspaceId, 'delivery']]);
      expect(server.hits.count).toBe(0);
    } finally {
      await server.close();
    }
  });

  it('allows an internal webhook with the password', async () => {
    mockSendDigest.mockResolvedValue(undefined);
    expect(await testRouteAction(draftId, webhook, 'right')).toBe('ok');
    expect(mockSendDigest).toHaveBeenCalledOnce();
  });

  it('asks for the password to test any typed address, including Slack, Discord and lookalikes', async () => {
    mockConfirmAdminPassword.mockResolvedValue(false);
    for (const output of [
      {
        kind: 'slack' as const,
        webhookUrl: 'https://hooks.slack.com.evil.example/services/x',
      },
      {
        kind: 'slack' as const,
        webhookUrl: 'https://hooks.slack.com:8443/services/x',
      },
      { kind: 'slack' as const, webhookUrl: 'https://hooks.slack.com/other/x' },
      {
        kind: 'discord' as const,
        webhookUrl: 'https://discord.com.evil.example/api/webhooks/1',
      },
    ])
      expect(await testRouteAction(draftId, output, null)).toBe('password');
    expect(mockSendDigest).not.toHaveBeenCalled();
    mockSendDigest.mockResolvedValue(undefined);
    const discord = {
      kind: 'discord' as const,
      webhookUrl: 'https://discord.com/api/webhooks/1/abc',
    };
    expect(await testRouteAction(draftId, discord, null)).toBe('password');
    expect(mockSendDigest).not.toHaveBeenCalled();
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(await testRouteAction(draftId, discord, 'right')).toBe('ok');
  });
});

describe('route helpers', () => {
  it('sends no relevance floor for a saved route that has none', () => {
    const saved = {
      id: 'r',
      name: null,
      kind: 'slack',
      label: null,
      minRelevance: null,
      source: null,
      briefs: true,
      connection: null,
      activity: '',
    };
    expect(routeMatch(routeDraft(saved))).toEqual({});
    expect(routeMatch(routeDraft({ ...saved, minRelevance: 0 }))).toEqual({
      minRelevance: 0,
    });
    expect(routeMatch(EMPTY_ROUTE)).toEqual({ minRelevance: 70 });
  });

  it('tells an untouched form from a half-filled one', () => {
    expect(routeStarted(EMPTY_ROUTE)).toBe(false);
    expect(routeStarted({ ...EMPTY_ROUTE, kind: 'webhook' })).toBe(false);
    expect(
      routeStarted({
        ...EMPTY_ROUTE,
        kind: 'webhook',
        url: 'https://example.com/test',
      }),
    ).toBe(true);
    expect(routeStarted({ ...EMPTY_ROUTE, teamId: 'team' })).toBe(true);
    expect(routeStarted({ ...EMPTY_ROUTE, name: 'Support' })).toBe(true);
    expect(routeStarted({ ...EMPTY_ROUTE, label: 'bug' })).toBe(true);
    expect(routeStarted({ ...EMPTY_ROUTE, briefs: false })).toBe(true);
  });

  it('builds a destination only when its required fields are filled', () => {
    expect(routeOutput(EMPTY_ROUTE)).toBeNull();
    expect(
      routeOutput({
        ...EMPTY_ROUTE,
        kind: 'webhook',
        url: 'https://a.example',
      }),
    ).toBeNull();
    expect(
      routeOutput({
        ...EMPTY_ROUTE,
        kind: 'webhook',
        url: ' https://a.example ',
        secret: 's'.repeat(32),
      }),
    ).toEqual({
      kind: 'webhook',
      url: 'https://a.example',
      secret: 's'.repeat(32),
    });
  });

  it('falls back to the destination kind when a route has no name', () => {
    expect(
      routeSummary(
        {
          id: 'r',
          name: null,
          kind: 'linear',
          label: null,
          minRelevance: 50,
          source: null,
          briefs: false,
          connection: null,
          activity: '',
        },
        [],
      ).title,
    ).toBe('Linear');
  });
});

describe('route actions while the workspace is not ready', () => {
  async function unreadableRoute() {
    const [route] = await db
      .insert(routes)
      .values({
        projectId: draftId,
        match: {},
        outputType: 'slack',
        outputConfig: encryptSecret(
          JSON.stringify(SLACK),
          randomBytes(32).toString('base64'),
        ),
      })
      .returning({ id: routes.id });
    if (route === undefined) throw new Error('no route');
    globalThis.openlistenClients = undefined;
    return route.id;
  }

  async function routeIds() {
    const rows = await db
      .select({ id: routes.id })
      .from(routes)
      .where(eq(routes.projectId, draftId));
    return rows.map((row) => row.id);
  }

  async function goLive() {
    await db
      .update(projects)
      .set({ draft: false })
      .where(eq(projects.id, draftId));
  }

  it('sends no test while a route cannot be read, keyless with saved routes, or suspended', async () => {
    await unreadableRoute();
    expect(await testRouteAction(draftId, SLACK, 'right')).toBe('unavailable');
    expect(
      await testRouteAction(
        draftId,
        { kind: 'linear', apiKey: 'lin_api_test', teamId: 'team' },
        'right',
      ),
    ).toBe('unavailable');
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect(await testRouteAction(draftId, SLACK, 'right')).toBe('unavailable');
    await db.delete(routes);
    expect(await testRouteAction(draftId, SLACK, 'right')).toBe('ok');
    await redis.del(
      ROUTE_TESTS_KEY,
      `${ROUTE_TESTS_KEY}:workspace:${ownerContext.workspaceId}`,
    );
    await db
      .update(workspaces)
      .set({ status: 'suspended' })
      .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
    try {
      expect(await testRouteAction(draftId, SLACK, 'right')).toBe(
        'unavailable',
      );
    } finally {
      await db
        .update(workspaces)
        .set({ status: 'active' })
        .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
    }
    expect(mockSendDigest).toHaveBeenCalledTimes(1);
    expect(mockCheckLinearTeam).not.toHaveBeenCalled();
  });

  it('lets a live project remove an unreadable route with the session, even without a key', async () => {
    await goLive();
    const id = await unreadableRoute();
    expect(
      await getRoutes(ownerContext, { id: draftId, packs: [] }),
    ).toMatchObject({
      canSave: false,
      canRemove: true,
      blocked: 'routes-unreadable',
    });
    expect(
      await saveRouteAction(
        draftId,
        {
          op: 'add',
          route: { name: 'Inbox', match: {}, output: SLACK, briefs: true },
        },
        'right',
      ),
    ).toBe('failed');
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect(
      (await getRoutes(ownerContext, { id: draftId, packs: [] })).blocked,
    ).toBe('no-key');
    mockConfirmAdminPassword.mockClear();
    expect(await saveRouteAction(draftId, { op: 'remove', id }, null)).toBe(
      'ok',
    );
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
    expect(await routeIds()).toEqual([]);
  });
});

describe('getRoutes connection health', () => {
  afterEach(async () => {
    await db.delete(schema.destinationRequests);
    await db.delete(routes);
    await db.delete(schema.destinationConnections);
    await db.delete(schema.oauthApplications);
  });

  it('shows a running refresh as transient, but as needing resolution once Disconnect has closed admission', async () => {
    const secret = randomBytes(32).toString('base64');
    vi.stubEnv('ENCRYPTION_KEY', secret);
    const appId = randomUUID();
    await db.insert(schema.oauthApplications).values({
      id: appId,
      provider: 'linear',
      generation: 1,
      enabled: true,
      secrets: encryptBound(
        JSON.stringify({ clientId: 'invented', clientSecret: 'invented' }),
        secret,
        oauthApplicationContext('linear', appId),
      ),
    });
    const { routeId, connectionId } = await seedLinearRoute(db, secret, {
      workspaceId: DEFAULT_WORKSPACE_ID,
      projectId: draftId,
      applicationId: appId,
      accessExpiresAt: new Date(Date.now() + 3_600_000),
    });
    const health = async () =>
      (await getRoutes(ownerContext, { id: draftId, packs: [] })).routes.find(
        (route) => route.id === routeId,
      )?.connection?.health;
    await db
      .update(schema.destinationConnections)
      .set({
        refreshState: 'running',
        refreshToken: randomUUID(),
        refreshStartedAt: new Date(),
        refreshClaimRevision: 1,
      })
      .where(eq(schema.destinationConnections.id, connectionId));
    expect(await health()).toBe('connected');
    await db
      .update(schema.destinationConnections)
      .set({ admissionClosedAt: new Date(), admissionClosedRevision: 2 })
      .where(eq(schema.destinationConnections.id, connectionId));
    expect(await health()).toBe('needs-resolution');
  });
});
