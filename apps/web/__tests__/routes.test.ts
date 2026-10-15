import { randomBytes } from 'node:crypto';

import {
  createDb,
  createRedis,
  loadBootstrapConfig,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { eq } from 'drizzle-orm';
import {
  afterAll,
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
import { routeOutput } from '../lib/routes/routeOutput.ts';
import { routeStarted } from '../lib/routes/routeStarted.ts';
import { routeSummary } from '../lib/routes/routeSummary.ts';
import { saveRoutesAction } from '../lib/routes/saveRoutesAction.ts';
import { testRouteAction } from '../lib/routes/testRouteAction.ts';
import { saveProductAction } from '../lib/setup/saveProductAction.ts';
import type { RoutesSave } from '../lib/types.ts';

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

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/requireSession.ts', () => ({
  requireSession: () => Promise.resolve(),
}));
vi.mock('../lib/auth/confirmAdminPassword.ts', () => ({
  confirmAdminPassword: mockConfirmAdminPassword,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => loadBootstrapConfig(process.env),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverRedis.ts', () => ({
  serverRedis: mockServerRedis,
}));
vi.mock('@openlisten/outputs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/outputs')>()),
  checkLinearTeam: mockCheckLinearTeam,
  sendDigest: mockSendDigest,
}));

const { projects, routes } = schema;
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
  redis = createRedis(loadBootstrapConfig().REDIS_URL);
  mockServerDb.mockReturnValue(db);
  mockServerRedis.mockReturnValue(redis);
});

beforeEach(async () => {
  vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
  await db.delete(projects);
  await redis.del(ROUTE_TESTS_KEY);
  mockConfirmAdminPassword.mockReset();
  mockConfirmAdminPassword.mockResolvedValue(true);
  mockSendDigest.mockReset();
  mockCheckLinearTeam.mockReset();
  const draft = await saveProductAction(null, {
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
  await redis.del(ROUTE_TESTS_KEY);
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
      .values({ name: 'Other', description: 'd' })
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

describe('testRouteAction', () => {
  it('sends only the fixed test text, once per window', async () => {
    mockSendDigest.mockResolvedValue(undefined);
    expect(await testRouteAction(SLACK, null)).toBe('ok');
    const sent = JSON.stringify(mockSendDigest.mock.calls[0]);
    expect(sent).toContain(TEST_MESSAGE_TEXT);
    expect(sent).not.toContain('Zuripay');
    expect(sent).not.toContain('Payments for Nigerian businesses');
    expect(await testRouteAction(SLACK, null)).toBe('busy');
  });

  it('only reads the team for Linear and reports a failure as status', async () => {
    mockCheckLinearTeam.mockResolvedValue(false);
    expect(
      await testRouteAction(
        { kind: 'linear', apiKey: 'lin_api_test', teamId: 'missing' },
        null,
      ),
    ).toBe('failed');
    expect(mockSendDigest).not.toHaveBeenCalled();
  });

  it('refuses a destination the save rules would refuse', async () => {
    expect(
      await testRouteAction(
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
    expect(await testRouteAction(webhook, null)).toBe('password');
    expect(await testRouteAction(webhook, 'wrong')).toBe('password');
    expect(mockSendDigest).not.toHaveBeenCalled();
  });

  it('refuses a malformed password before checking it or sending', async () => {
    expect(await testRouteAction(webhook, 42)).toBe('invalid');
    expect(await testRouteAction(webhook, { length: 1 })).toBe('invalid');
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
    expect(mockSendDigest).not.toHaveBeenCalled();
  });

  it('allows an internal webhook with the password', async () => {
    mockSendDigest.mockResolvedValue(undefined);
    expect(await testRouteAction(webhook, 'right')).toBe('ok');
    expect(mockSendDigest).toHaveBeenCalledOnce();
  });

  it('treats lookalike Slack and Discord addresses as typed addresses', async () => {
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
      expect(await testRouteAction(output, null)).toBe('password');
    expect(mockSendDigest).not.toHaveBeenCalled();
    mockSendDigest.mockResolvedValue(undefined);
    expect(
      await testRouteAction(
        {
          kind: 'discord',
          webhookUrl: 'https://discord.com/api/webhooks/1/abc',
        },
        null,
      ),
    ).toBe('ok');
  });
});

describe('route helpers', () => {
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
      routeSummary({
        id: 'r',
        name: null,
        kind: 'linear',
        label: null,
        minRelevance: 50,
        source: null,
        briefs: false,
      }),
    ).toEqual({ title: 'Linear', detail: 'Relevance ≥ 50' });
  });
});
