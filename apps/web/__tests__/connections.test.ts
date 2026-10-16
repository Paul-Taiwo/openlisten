import { randomBytes } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  LEGACY_SETTINGS_PROVENANCE,
  createDb,
  createRedis,
  encryptSecret,
  loadBootstrapConfig,
  readSettings,
  runMigrations,
  schema,
  sealSettings,
} from '@openlisten/core';
import type * as Llm from '@openlisten/llm';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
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

import { connectionsChange } from '../lib/connections/connectionsChange.ts';
import { connectionsData } from '../lib/connections/connectionsData.ts';
import { resetSettingsAction } from '../lib/connections/resetSettingsAction.ts';
import { saveConnectionsAction } from '../lib/connections/saveConnectionsAction.ts';
import { testConnectionAction } from '../lib/connections/testConnectionAction.ts';
import {
  CONNECTION_TESTS_KEY,
  CONNECTION_TESTS_MAX,
} from '../lib/constants.ts';
import { saveRoutesAction } from '../lib/routes/saveRoutesAction.ts';
import { saveKeywordsAction } from '../lib/setup/saveKeywordsAction.ts';
import { saveProductAction } from '../lib/setup/saveProductAction.ts';
import { startListeningAction } from '../lib/setup/startListeningAction.ts';
import type { ConnectionsForm } from '../lib/types.ts';
import { countingServer } from './fakes/countingServer.ts';
import { ownerContext } from './fakes/ownerContext.ts';

const {
  mockCheckLlm,
  mockCheckGitHub,
  mockConfirmAdminPassword,
  mockServerDb,
  mockServerRedis,
} = vi.hoisted(() => ({
  mockCheckLlm: vi.fn(),
  mockCheckGitHub: vi.fn(),
  mockConfirmAdminPassword: vi.fn(),
  mockServerDb: vi.fn(),
  mockServerRedis: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionOrigin.ts', () => import('./fakes/actionOrigin.ts'));
vi.mock('../lib/auth/actionScope.ts', () => import('./fakes/actionScope.ts'));
vi.mock('../lib/auth/pageScope.ts', () => import('./fakes/pageScope.ts'));
vi.mock('../lib/auth/recheckScope.ts', () => import('./fakes/recheckScope.ts'));
vi.mock('../lib/auth/stepUpGate.ts', async () => ({
  stepUpGate: (await import('./fakes/stepUpGate.ts')).fakeStepUpGate(
    mockConfirmAdminPassword,
  ),
}));
vi.mock('../lib/projects/selectProject.ts', () => ({
  selectProject: () => Promise.resolve(),
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => loadBootstrapConfig(process.env),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverRedis.ts', () => ({
  serverRedis: mockServerRedis,
}));
vi.mock('../lib/server/serverPacks.ts', () => ({
  serverPacks: () => Promise.resolve([]),
}));
const { mockWorkspaceFetch } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
}));
vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation(actual.workspaceFetch);
  return { ...actual, workspaceFetch: mockWorkspaceFetch };
});
vi.mock('@openlisten/llm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/llm')>()),
  checkLlm: mockCheckLlm,
}));
vi.mock('@openlisten/sources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/sources')>()),
  checkGitHub: mockCheckGitHub,
}));

const { projects, routes, sources, workspaceSettings, workspaces } = schema;
const KEY = randomBytes(32).toString('base64');
const PRODUCT = {
  name: 'Zuripay',
  website: 'https://zuripay.example',
  description: 'Payments',
  xHandle: '',
};
const SOURCES = { hn: true, lobsters: false, rss: [] };

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let redis: ReturnType<typeof createRedis>;
let draftId: string;

function form(overrides: Partial<ConnectionsForm> = {}): ConnectionsForm {
  return {
    revision: 0,
    password: null,
    set: {},
    clear: [],
    sources: SOURCES,
    ...overrides,
  };
}

async function sourceTypes(projectId: string) {
  const rows = await db
    .select({ type: sources.type, enabled: sources.enabled })
    .from(sources)
    .where(eq(sources.projectId, projectId));
  return rows.sort((a, b) => a.type.localeCompare(b.type));
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  redis = createRedis(loadBootstrapConfig().REDIS_URL);
  mockServerDb.mockReturnValue(db);
  mockServerRedis.mockReturnValue(redis);
  await initializeSettings(db, { ...testEnv(), ENCRYPTION_KEY: KEY });
});

beforeEach(async () => {
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  await db.delete(workspaceSettings);
  await db.delete(projects);
  await redis.del(
    CONNECTION_TESTS_KEY,
    `${CONNECTION_TESTS_KEY}:workspace:${ownerContext.workspaceId}`,
  );
  mockConfirmAdminPassword.mockReset();
  mockCheckGitHub.mockReset();
  const saved = await saveProductAction(null, DEFAULT_WORKSPACE_ID, PRODUCT);
  if (saved.status !== 'ok') throw new Error('draft was not created');
  draftId = saved.projectId;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await redis.del(
    CONNECTION_TESTS_KEY,
    `${CONNECTION_TESTS_KEY}:workspace:${ownerContext.workspaceId}`,
  );
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

describe('saveConnectionsAction', () => {
  it('saves source choices without a password', async () => {
    expect(await saveConnectionsAction(draftId, form())).toBe('ok');
    expect(await sourceTypes(draftId)).toEqual([
      { type: 'hn', enabled: false },
    ]);
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
  });

  it('re-binds a copied legacy row before the first save merges into it', async () => {
    globalThis.openlistenClients = undefined;
    await db.insert(workspaceSettings).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      value: encryptSecret(JSON.stringify({ GITHUB_TOKEN: 'gh-legacy' }), KEY),
      revision: 3,
      updatedAt: new Date(),
      legacyContext: LEGACY_SETTINGS_PROVENANCE,
    });
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(
      await saveConnectionsAction(
        draftId,
        form({
          revision: 3,
          set: { BLUESKY_HANDLE: 'me.bsky.social' },
          password: 'right',
        }),
      ),
    ).toBe('ok');
    expect(await readSettings(db, KEY, DEFAULT_WORKSPACE_ID)).toEqual({
      status: 'ok',
      secrets: { GITHUB_TOKEN: 'gh-legacy' },
      options: { BLUESKY_HANDLE: 'me.bsky.social' },
      revision: 4,
    });
  });

  it('saves nothing at all when a key change has no valid password', async () => {
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(
      await saveConnectionsAction(
        draftId,
        form({ set: { GITHUB_TOKEN: 'gh-token' }, password: 'wrong' }),
      ),
    ).toBe('password');
    expect(
      await saveConnectionsAction(
        draftId,
        form({ set: { LLM_PRICE_INPUT_PER_MTOK: '0' } }),
      ),
    ).toBe('password');
    expect(await sourceTypes(draftId)).toEqual([]);
    expect(await db.select().from(workspaceSettings)).toEqual([]);
  });

  it('saves keys after the password and adds their sources, all off', async () => {
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(
      await saveConnectionsAction(
        draftId,
        form({
          set: { GITHUB_TOKEN: 'gh-token', X_BEARER_TOKEN: 'x-token' },
          password: 'right',
        }),
      ),
    ).toBe('ok');
    expect(await sourceTypes(draftId)).toEqual([
      { type: 'github', enabled: false },
      { type: 'hn', enabled: false },
      { type: 'x', enabled: false },
    ]);
  });

  it('never sends a saved secret to the page', async () => {
    mockConfirmAdminPassword.mockResolvedValue(true);
    await saveConnectionsAction(
      draftId,
      form({
        set: {
          GITHUB_TOKEN: 'gh-secret-value',
          BLUESKY_HANDLE: 'me.bsky.social',
        },
        password: 'right',
      }),
    );
    const data = await connectionsData(ownerContext, draftId);
    expect(JSON.stringify(data)).not.toContain('gh-secret-value');
    expect(data.stored).toEqual(
      expect.arrayContaining(['GITHUB_TOKEN', 'BLUESKY_HANDLE']),
    );
    expect(data.values.BLUESKY_HANDLE).toBe('me.bsky.social');
    expect(data.secrets).toContain('GITHUB_TOKEN');
  });

  it('refuses a stale revision', async () => {
    mockConfirmAdminPassword.mockResolvedValue(true);
    await saveConnectionsAction(
      draftId,
      form({ set: { GITHUB_TOKEN: 'one' }, password: 'right' }),
    );
    expect(
      await saveConnectionsAction(
        draftId,
        form({ set: { GITHUB_TOKEN: 'two' }, password: 'right' }),
      ),
    ).toBe('conflict');
  });

  it('saves no keys for a project that went live meanwhile', async () => {
    await db
      .update(projects)
      .set({ draft: false })
      .where(eq(projects.id, draftId));
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(
      await saveConnectionsAction(
        draftId,
        form({ set: { GITHUB_TOKEN: 'gh' }, password: 'right' }),
      ),
    ).toBe('failed');
    expect(await db.select().from(workspaceSettings)).toEqual([]);
  });
});

describe('connectionsData status', () => {
  it('starts with the free sources ticked and reports a missing key', async () => {
    vi.stubEnv('ENCRYPTION_KEY', '');
    const data = await connectionsData(ownerContext, draftId);
    expect(data.status).toBe('no-key');
    expect(data.sources).toEqual({ hn: true, lobsters: true, rss: [] });
  });

  it('reads back a saved RSS feed', async () => {
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(
      await saveConnectionsAction(
        draftId,
        form({
          password: 'right',
          sources: {
            hn: true,
            lobsters: false,
            rss: ['https://zuripay.example/feed.xml'],
          },
        }),
      ),
    ).toBe('ok');
    expect((await connectionsData(ownerContext, draftId)).sources.rss).toEqual([
      'https://zuripay.example/feed.xml',
    ]);
  });

  it('needs the admin password to add a new feed address, and writes nothing without it', async () => {
    const feed = {
      hn: true,
      lobsters: false,
      rss: ['http://10.0.0.5/internal.xml'],
    };
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(
      await saveConnectionsAction(
        draftId,
        form({ password: 'wrong', sources: feed }),
      ),
    ).toBe('password');
    expect(await sourceTypes(draftId)).toEqual([]);
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(
      await saveConnectionsAction(
        draftId,
        form({ password: 'right', sources: feed }),
      ),
    ).toBe('ok');
    mockConfirmAdminPassword.mockClear();
    expect(await saveConnectionsAction(draftId, form({ sources: feed }))).toBe(
      'ok',
    );
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
    expect((await connectionsData(ownerContext, draftId)).sources.rss).toEqual([
      'http://10.0.0.5/internal.xml',
    ]);
  });

  it('ignores credentials in env, so a keyless workspace adds only free sources', async () => {
    vi.stubEnv('ENCRYPTION_KEY', '');
    vi.stubEnv('GITHUB_TOKEN', 'env-token');
    expect((await connectionsData(ownerContext, draftId)).status).toBe(
      'no-key',
    );
    expect(await saveConnectionsAction(draftId, form())).toBe('ok');
    expect(await sourceTypes(draftId)).toEqual([
      { type: 'hn', enabled: false },
    ]);
    expect(await db.select().from(workspaceSettings)).toEqual([]);
  });

  it('ignores a bad product value in env once settings are imported', async () => {
    vi.stubEnv('LLM_PROVIDER', 'not-a-provider');
    expect((await connectionsData(ownerContext, draftId)).status).toBe('ok');
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect((await connectionsData(ownerContext, draftId)).status).toBe(
      'no-key',
    );
    vi.stubEnv('LLM_PROVIDER', 'ollama');
  });

  it('saves free-source choices while env holds a bad product value, with or without a key, keeping keyed rows', async () => {
    mockConfirmAdminPassword.mockResolvedValue(true);
    await saveConnectionsAction(
      draftId,
      form({ set: { GITHUB_TOKEN: 'gh' }, password: 'right' }),
    );
    vi.stubEnv('LLM_PROVIDER', 'not-a-provider');
    expect(
      await saveConnectionsAction(
        draftId,
        form({
          revision: 1,
          sources: { hn: false, lobsters: true, rss: [] },
        }),
      ),
    ).toBe('ok');
    expect(await sourceTypes(draftId)).toEqual([
      { type: 'github', enabled: false },
      { type: 'lobsters', enabled: false },
    ]);
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect(
      await saveConnectionsAction(
        draftId,
        form({ revision: 2, sources: { hn: true, lobsters: false, rss: [] } }),
      ),
    ).toBe('ok');
    expect(await sourceTypes(draftId)).toEqual([
      { type: 'github', enabled: false },
      { type: 'hn', enabled: false },
    ]);
    vi.stubEnv('LLM_PROVIDER', 'ollama');
  });

  it('refuses a malformed project id', async () => {
    expect(await saveConnectionsAction('not-a-uuid', form())).toBe('invalid');
  });

  it('reports locked keys when they were saved and the key is gone', async () => {
    mockConfirmAdminPassword.mockResolvedValue(true);
    await saveConnectionsAction(
      draftId,
      form({ set: { GITHUB_TOKEN: 'gh' }, password: 'right' }),
    );
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect((await connectionsData(ownerContext, draftId)).status).toBe(
      'locked',
    );
    expect(await saveConnectionsAction(draftId, form({ revision: 1 }))).toBe(
      'ok',
    );
  });
});

describe('resetSettingsAction', () => {
  it('only clears keys that can no longer be read, after the password', async () => {
    mockConfirmAdminPassword.mockResolvedValue(true);
    await saveConnectionsAction(
      draftId,
      form({ set: { GITHUB_TOKEN: 'gh' }, password: 'right' }),
    );
    expect(await resetSettingsAction(draftId, 'right')).toBe('not-needed');
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    expect((await connectionsData(ownerContext, draftId)).status).toBe(
      'unreadable',
    );
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(await resetSettingsAction(draftId, 'wrong')).toBe('password');
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(await resetSettingsAction(draftId, 'right')).toBe('ok');
    expect((await connectionsData(ownerContext, draftId)).status).toBe('ok');
  });
});

describe('resetSettingsAction when saved values fail validation', () => {
  it('offers and performs the clear for a saved value that is no longer valid', async () => {
    await db.insert(workspaceSettings).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      value: sealSettings({}, KEY, DEFAULT_WORKSPACE_ID),
      options: { OLLAMA_BASE_URL: 'file:///etc/passwd' },
      revision: 4,
      updatedAt: new Date(),
    });
    expect((await connectionsData(ownerContext, draftId)).status).toBe(
      'unreadable',
    );
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(await resetSettingsAction(draftId, 'right')).toBe('ok');
    expect((await connectionsData(ownerContext, draftId)).status).toBe('ok');
  });
});

describe('testConnectionAction', () => {
  it('tests the unsaved values and stops after the per-minute limit', async () => {
    mockCheckGitHub.mockResolvedValue('ok');
    expect(
      await testConnectionAction(
        draftId,
        'github',
        {
          set: { GITHUB_TOKEN: 'unsaved' },
          clear: [],
        },
        null,
      ),
    ).toBe('ok');
    expect(mockCheckGitHub.mock.calls[0]?.[0]).toMatchObject({
      GITHUB_TOKEN: 'unsaved',
    });
    for (let index = 1; index < CONNECTION_TESTS_MAX; index += 1)
      await testConnectionAction(
        draftId,
        'github',
        { set: {}, clear: [] },
        null,
      );
    expect(
      await testConnectionAction(
        draftId,
        'github',
        { set: {}, clear: [] },
        null,
      ),
    ).toBe('busy');
    expect(
      await testConnectionAction(draftId, 'x', { set: {}, clear: [] }, null),
    ).toBe('invalid');
  });
});

describe('testConnectionAction for Ollama', () => {
  it('contacts a self-hosted Ollama address only after the password', async () => {
    mockCheckLlm.mockResolvedValue({ status: 'ok' });
    const form = {
      set: {
        LLM_PROVIDER: 'ollama',
        OLLAMA_BASE_URL: 'http://10.0.0.5:11434/v1',
      },
      clear: [],
    };
    expect(await testConnectionAction(draftId, 'ai', form, 42)).toBe('invalid');
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(await testConnectionAction(draftId, 'ai', form, null)).toBe(
      'password',
    );
    expect(await testConnectionAction(draftId, 'ai', form, 'wrong')).toBe(
      'password',
    );
    expect(mockCheckLlm).not.toHaveBeenCalled();
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(await testConnectionAction(draftId, 'ai', form, 'right')).toBe('ok');
  });

  it.each([
    [
      'a local Ollama',
      (port: number) => `http://127.0.0.1:${String(port)}/v1`,
      'refused-address',
    ],
    [
      'a plain http Ollama',
      () => 'http://ollama.invented/v1',
      'refused-insecure',
    ],
  ])(
    'refuses %s through the workspace credentialed policy without connecting',
    async (name, baseUrl, outcome) => {
      const server = await countingServer();
      try {
        const { checkLlm } =
          await vi.importActual<typeof Llm>('@openlisten/llm');
        mockCheckLlm.mockImplementation(checkLlm);
        mockConfirmAdminPassword.mockResolvedValue(true);
        mockWorkspaceFetch.mockClear();
        expect(
          await testConnectionAction(
            draftId,
            'ai',
            {
              set: {
                LLM_PROVIDER: 'ollama',
                LLM_MODEL: 'invented-model',
                OLLAMA_BASE_URL: baseUrl(server.port),
              },
              clear: [],
            },
            'right',
          ),
        ).toBe(outcome);
        expect(
          mockWorkspaceFetch.mock.calls.map(([, workspaceId, purpose]) => [
            workspaceId,
            purpose,
          ]),
        ).toEqual([[ownerContext.workspaceId, 'credentialed']]);
        expect(server.hits.count).toBe(0);
      } finally {
        await server.close();
      }
    },
  );
});

describe('connectionsChange', () => {
  it('sends typed secrets, explicit clears and changed values only', async () => {
    const data = await connectionsData(ownerContext, draftId);
    const change = connectionsChange(
      {
        ...data,
        stored: ['GITHUB_TOKEN', 'BLUESKY_HANDLE'],
        values: { ...data.values, BLUESKY_HANDLE: 'old.bsky.social' },
      },
      {
        ...data.values,
        X_BEARER_TOKEN: '',
        OPENAI_API_KEY: ' sk-typed ',
        BLUESKY_HANDLE: '',
      },
      ['GITHUB_TOKEN'],
    );
    expect(change).toEqual({
      set: { OPENAI_API_KEY: 'sk-typed' },
      clear: ['GITHUB_TOKEN', 'BLUESKY_HANDLE'],
    });
  });
});

describe('startListeningAction', () => {
  it('turns on the free and keyed sources but leaves X off for its consent', async () => {
    mockConfirmAdminPassword.mockResolvedValue(true);
    await saveConnectionsAction(
      draftId,
      form({
        set: { GITHUB_TOKEN: 'gh', X_BEARER_TOKEN: 'x' },
        password: 'right',
      }),
    );
    await saveKeywordsAction(draftId, [
      { term: 'Zuripay', group: 'brand', position: 0, kept: true },
    ]);
    expect(await startListeningAction(draftId, false)).toBe('ok');
    expect(await sourceTypes(draftId)).toEqual([
      { type: 'github', enabled: true },
      { type: 'hn', enabled: true },
      { type: 'x', enabled: false },
    ]);
  });
});

describe('workspace state and recovery', () => {
  const OTHER_KEY = randomBytes(32).toString('base64');
  const slack = JSON.stringify({
    kind: 'slack',
    webhookUrl: 'https://hooks.slack.com/services/fake',
  });

  async function unreadableRoute() {
    const [route] = await db
      .insert(routes)
      .values({
        projectId: draftId,
        match: {},
        outputType: 'slack',
        outputConfig: encryptSecret(slack, OTHER_KEY),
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

  async function storeSettings(value: string, options = {}) {
    await db.insert(workspaceSettings).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      value,
      options,
      revision: 1,
      updatedAt: new Date(),
    });
  }

  it('holds healthy settings with an unreadable route: no network, no writes, then Remove recovers it', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'env-token');
    await storeSettings(sealSettings({}, KEY, DEFAULT_WORKSPACE_ID), {
      BLUESKY_HANDLE: 'me.bsky.social',
    });
    const routeId = await unreadableRoute();
    const data = await connectionsData(ownerContext, draftId);
    expect(data).toMatchObject({ status: 'routes-unreadable', stored: [] });
    expect(data.routeRepairs.map((repair) => repair.name)).toEqual([
      PRODUCT.name,
    ]);
    expect(data.routeRepairs[0]?.url).toContain('step=routes');
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(
      await testConnectionAction(
        draftId,
        'github',
        { set: {}, clear: [] },
        null,
      ),
    ).toBe('invalid');
    expect(mockCheckGitHub).not.toHaveBeenCalled();
    const before = await db.select().from(workspaceSettings);
    expect(
      await saveConnectionsAction(
        draftId,
        form({ revision: 1, set: { GITHUB_TOKEN: 'gh' }, password: 'right' }),
      ),
    ).toBe('unreadable');
    expect(await saveConnectionsAction(draftId, form({ revision: 1 }))).toBe(
      'unreadable',
    );
    expect(await db.select().from(workspaceSettings)).toEqual(before);
    expect(await sourceTypes(draftId)).toEqual([]);
    expect(await startListeningAction(draftId, false)).toBe('failed');
    expect(await resetSettingsAction(draftId, 'right')).toBe('not-needed');
    expect(await db.select().from(workspaceSettings)).toEqual(before);
    expect(
      await saveRoutesAction(draftId, {
        add: null,
        remove: [routeId],
        password: 'right',
      }),
    ).toBe('ok');
    expect(await routeIds()).toEqual([]);
    expect((await connectionsData(ownerContext, draftId)).status).toBe('ok');
  });

  it('removes an unreadable route with the password and no encryption key', async () => {
    const routeId = await unreadableRoute();
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect((await connectionsData(ownerContext, draftId)).status).toBe(
      'locked',
    );
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(
      await saveRoutesAction(draftId, {
        add: null,
        remove: [routeId],
        password: 'wrong',
      }),
    ).toBe('password');
    expect(await routeIds()).toEqual([routeId]);
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(
      await saveRoutesAction(draftId, {
        add: null,
        remove: [routeId],
        password: 'right',
      }),
    ).toBe('ok');
    expect(await routeIds()).toEqual([]);
  });

  it('never lends .env credentials to a keyless workspace that has saved routes', async () => {
    await unreadableRoute();
    vi.stubEnv('ENCRYPTION_KEY', '');
    vi.stubEnv('GITHUB_TOKEN', 'env-token');
    expect((await connectionsData(ownerContext, draftId)).status).toBe(
      'locked',
    );
    expect(await saveConnectionsAction(draftId, form())).toBe('ok');
    expect(await sourceTypes(draftId)).toEqual([
      { type: 'hn', enabled: false },
    ]);
    expect(
      await testConnectionAction(
        draftId,
        'github',
        { set: {}, clear: [] },
        null,
      ),
    ).toBe('invalid');
    expect(mockCheckGitHub).not.toHaveBeenCalled();
    expect(await startListeningAction(draftId, false)).toBe('failed');
  });

  it('recovers damaged settings and a damaged route in two explicit steps', async () => {
    await storeSettings(
      sealSettings({ GITHUB_TOKEN: 'gh' }, OTHER_KEY, DEFAULT_WORKSPACE_ID),
    );
    const routeId = await unreadableRoute();
    expect((await connectionsData(ownerContext, draftId)).status).toBe(
      'unreadable',
    );
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(await resetSettingsAction(draftId, 'right')).toBe('ok');
    expect((await connectionsData(ownerContext, draftId)).status).toBe(
      'routes-unreadable',
    );
    expect(await resetSettingsAction(draftId, 'right')).toBe('not-needed');
    expect(
      await saveRoutesAction(draftId, {
        add: null,
        remove: [routeId],
        password: 'right',
      }),
    ).toBe('ok');
    expect((await connectionsData(ownerContext, draftId)).status).toBe('ok');
  });

  it('refuses everything, recovery included, while the workspace is suspended', async () => {
    const routeId = await unreadableRoute();
    await db
      .update(workspaces)
      .set({ status: 'suspended' })
      .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
    try {
      mockConfirmAdminPassword.mockResolvedValue(true);
      expect((await connectionsData(ownerContext, draftId)).status).toBe(
        'suspended',
      );
      expect(await saveConnectionsAction(draftId, form())).toBe('unreadable');
      expect(await resetSettingsAction(draftId, 'right')).toBe('not-needed');
      expect(
        await saveRoutesAction(draftId, {
          add: null,
          remove: [routeId],
          password: 'right',
        }),
      ).toBe('failed');
      expect(await routeIds()).toEqual([routeId]);
      expect(await startListeningAction(draftId, false)).toBe('failed');
    } finally {
      await db
        .update(workspaces)
        .set({ status: 'active' })
        .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
    }
  });
});
