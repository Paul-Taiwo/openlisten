import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  LEGACY_SETTINGS_PROVENANCE,
  createDb,
  encryptSecret,
  loadBootstrapConfig,
  runMigrations,
  schema,
} from '@openlisten/core';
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

import { runtimeConfig } from '../lib/server/runtimeConfig.ts';
import { ownerContext } from './fakes/ownerContext.ts';

const { mockServerDb } = vi.hoisted(() => ({ mockServerDb: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => loadBootstrapConfig(process.env),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));

const KEY = randomBytes(32).toString('base64');
const { projects, routes, workspaceSettings } = schema;

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
let routeId: string;

async function storedValue() {
  const [row] = await db
    .select({ value: workspaceSettings.value })
    .from(workspaceSettings);
  return row?.value;
}

async function routeConfig() {
  const [row] = await db
    .select({ outputConfig: routes.outputConfig })
    .from(routes)
    .where(eq(routes.id, routeId));
  return row?.outputConfig;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
  await initializeSettings(db, { ...testEnv(), ENCRYPTION_KEY: KEY });
});

beforeEach(async () => {
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  vi.stubEnv('LOG_LEVEL', 'silent');
  globalThis.openlistenClients = undefined;
  await db.delete(workspaceSettings);
  await db.delete(projects);
  await db.insert(workspaceSettings).values({
    workspaceId: DEFAULT_WORKSPACE_ID,
    value: encryptSecret(JSON.stringify({ GITHUB_TOKEN: 'gh-legacy' }), KEY),
    revision: 2,
    updatedAt: new Date('2026-09-01T08:00:00Z'),
    legacyContext: LEGACY_SETTINGS_PROVENANCE,
  });
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Payments',
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('no project');
  projectId = project.id;
  const [route] = await db
    .insert(routes)
    .values({
      projectId,
      match: {},
      outputType: 'slack',
      outputConfig: encryptSecret(
        JSON.stringify({
          kind: 'slack',
          webhookUrl: 'https://hooks.slack.com/services/fake',
        }),
        KEY,
      ),
    })
    .returning({ id: routes.id });
  if (route === undefined) throw new Error('no route');
  routeId = route.id;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.$client.end();
  await testDb.drop();
});

function contextFor(workspaceId: string) {
  return { ...ownerContext, workspaceId };
}

describe('settings access on a web-first start', () => {
  it('re-binds the project’s workspace before the first read uses it', async () => {
    const [first, second] = await Promise.all([
      runtimeConfig(contextFor(DEFAULT_WORKSPACE_ID)),
      runtimeConfig(contextFor(DEFAULT_WORKSPACE_ID)),
    ]);
    if (first.status !== 'ok' || second.status !== 'ok')
      throw new Error(`${first.status} ${second.status}`);
    expect(first.config.GITHUB_TOKEN).toBe('gh-legacy');
    expect(second.config.GITHUB_TOKEN).toBe('gh-legacy');
    expect((await storedValue())?.startsWith('v2.')).toBe(true);
    expect((await routeConfig())?.startsWith('v2.')).toBe(true);
  });

  it('leaves the rows alone and unreadable without a key', async () => {
    vi.stubEnv('ENCRYPTION_KEY', '');
    const before = await storedValue();
    const route = await routeConfig();
    expect((await runtimeConfig(contextFor(DEFAULT_WORKSPACE_ID))).status).toBe(
      'unreadable',
    );
    expect(await storedValue()).toBe(before);
    expect(await routeConfig()).toBe(route);
  });

  it('reads nothing for an unknown workspace', async () => {
    expect((await runtimeConfig(contextFor(randomUUID()))).status).toBe(
      'unreadable',
    );
  });
});
