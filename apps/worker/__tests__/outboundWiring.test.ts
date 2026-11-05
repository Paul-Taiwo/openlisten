import { createServer } from 'node:http';

import {
  DEFAULT_WORKSPACE_ID,
  approveNetworkException,
  createDb,
  createLogger,
  networkPolicyRevision,
  refusalOutcome,
  removeNetworkException,
  runMigrations,
  settingsRevision,
  schema,
  type Config,
  type OutboundScope,
  type Db,
  type Project,
  type Source,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testConfig,
  testEnv,
} from '@openlisten/core/testing';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { z } from 'zod';

import { createPollers } from '../src/polling/createPollers.ts';
import { buildRuntime } from '../src/runtime/buildRuntime.ts';
import { REGISTRY_MAX_WORKSPACES } from '../src/constants.ts';
import { createRuntimeRegistry } from '../src/runtime/createRuntimeRegistry.ts';
import type { Runtime, RuntimeRegistry } from '../src/types.ts';

const { mockWorkspaceFetch, used } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
  used: new Array<string>(),
}));

vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation((db, workspaceId, purpose) => {
    const real = actual.workspaceFetch(db, workspaceId, purpose);
    return (input, init) => {
      used.push(purpose);
      return real(input, init);
    };
  });
  return { ...actual, workspaceFetch: mockWorkspaceFetch };
});

const WORKSPACE = DEFAULT_WORKSPACE_ID;
let testDb: TestDatabase;
let db: Db;
const server = createServer();
const hits = { count: 0 };
server.on('connection', (socket) => {
  hits.count += 1;
  socket.destroy();
});
let port = 0;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string')
    throw new Error('no port');
  ({ port } = address);
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.$client.end();
  await testDb.drop();
});

function scopes() {
  return mockWorkspaceFetch.mock.calls.map(([, workspaceId, purpose]) => [
    workspaceId,
    purpose,
  ]);
}

beforeEach(() => {
  used.length = 0;
  hits.count = 0;
  mockWorkspaceFetch.mockClear();
});

const source: Source = {
  id: 's',
  projectId: 'p',
  type: 'rss',
  config: {},
  cursor: null,
  pollIntervalMinutes: 30,
  surgeUntil: null,
  enabled: true,
  pollGeneration: 0,
};
const project: Project = {
  id: 'p',
  workspaceId: WORKSPACE,
  name: 'p',
  website: null,
  description: 'd',
  xHandle: null,
  packs: [],
  keywords: ['x'],
  negativeKeywords: [],
  founderHandles: [],
  draft: false,
  sample: false,
  xCapUsd: null,
  llmBudgetUsd: null,
  briefTime: null,
  briefTimezone: null,
  briefQuietDay: null,
  suggestedAt: null,
  deletedAt: null,
  deletedBy: null,
};
const budget = {
  reserve: () => Promise.reject(new Error('not used')),
};
const silent = createLogger({ name: 'test', level: 'silent' });

function pollers(
  values: Record<string, string> = {},
  adminValues: Partial<Config> = {},
) {
  const { config, limits } = testConfig(values);
  return createPollers(
    db,
    { ...config, ...adminValues },
    limits,
    silent,
    [],
    () => new Date(),
    WORKSPACE,
  );
}

describe('worker outbound wiring', () => {
  it('scopes poller transports to the workspace, public reads apart from credentialed ones', () => {
    pollers();
    expect(scopes()).toEqual([
      [WORKSPACE, 'public-read'],
      [WORKSPACE, 'credentialed'],
    ]);
  });

  it('refuses a private RSS feed through the public-read policy without connecting', async () => {
    const poll = pollers().rss?.({
      source: {
        ...source,
        config: { url: `http://localhost:${String(port)}/feed` },
      },
      project,
      budget,
      surgeActive: false,
      signal: new AbortController().signal,
    });
    const error: unknown = await poll?.catch((reason: unknown) => reason);
    expect(refusalOutcome(error)).toBe('refused-address');
    expect(used).toEqual(['public-read']);
    expect(hits.count).toBe(0);
  });

  it('refuses a private Bluesky service through the credentialed policy without connecting', async () => {
    const poll = pollers(
      {
        BLUESKY_HANDLE: 'invented.example',
        BLUESKY_APP_PASSWORD: 'invented-password',
      },
      { BLUESKY_SERVICE_URL: `https://localhost:${String(port)}` },
    ).bluesky?.({
      source: { ...source, type: 'bluesky' },
      project,
      budget,
      surgeActive: false,
      signal: new AbortController().signal,
    });
    const error: unknown = await poll?.catch((reason: unknown) => reason);
    expect(refusalOutcome(error)).toBe('refused-address');
    expect(used).toEqual(['credentialed']);
    expect(hits.count).toBe(0);
  });

  it('gives the LLM a credentialed workspace transport that refuses a local Ollama', async () => {
    const { config, limits } = testConfig({
      LLM_MODEL: 'invented-model',
      OLLAMA_BASE_URL: `http://127.0.0.1:${String(port)}/v1`,
    });
    const runtime = buildRuntime(
      db,
      config,
      limits,
      silent,
      [],
      () => new Date(),
      WORKSPACE,
      await networkPolicyRevision(db, WORKSPACE),
    );
    expect(scopes()).toContainEqual([WORKSPACE, 'credentialed']);
    const error: unknown = await runtime.llm?.provider
      .complete({
        system: 's',
        prompt: 'p',
        schema: z.object({}),
        schemaName: 'out',
      })
      .catch((reason: unknown) => reason);
    expect(refusalOutcome(error)).toBe('refused-address');
    expect(used).toEqual(['credentialed']);
    expect(hits.count).toBe(0);
  });
});

describe('worker outbound wiring with a network exception', () => {
  const scope: OutboundScope = { kind: 'workspace', workspaceId: WORKSPACE };
  const approval = { id: '', actor: '' };

  beforeAll(async () => {
    const [user] = await db
      .insert(schema.users)
      .values({
        email: 'super-admin@invented.example',
        passwordHash: 'invented-hash',
        superAdmin: true,
        passwordChangedAt: new Date(),
      })
      .returning({ id: schema.users.id });
    if (user === undefined) throw new Error('no super admin');
    approval.actor = user.id;
    const outcome = await approveNetworkException(
      db,
      {
        scope,
        revision: 0,
        scheme: 'http',
        host: '127.0.0.1',
        port,
        address: '127.0.0.1',
        label: 'Local services',
      },
      new Date(),
      () => Promise.resolve(approval.actor),
    );
    if (outcome.status !== 'ok') throw new Error(outcome.status);
    approval.id = outcome.id;
  });

  afterAll(async () => {
    await removeNetworkException(
      db,
      { scope, revision: 1, id: approval.id },
      new Date(),
      () => Promise.resolve(approval.actor),
    );
  });

  it('lets the RSS poller reach an approved private feed', async () => {
    const poll = pollers().rss?.({
      source: {
        ...source,
        config: { url: `http://127.0.0.1:${String(port)}/feed` },
      },
      project,
      budget,
      surgeActive: false,
      signal: new AbortController().signal,
    });
    await poll?.catch((reason: unknown) => reason);
    expect(used).toEqual(['public-read']);
    expect(hits.count).toBeGreaterThan(0);
  });

  it('lets the credentialed LLM client reach an approved local Ollama', async () => {
    const { config, limits } = testConfig({
      LLM_MODEL: 'invented-model',
      OLLAMA_BASE_URL: `http://127.0.0.1:${String(port)}/v1`,
    });
    const runtime = buildRuntime(
      db,
      config,
      limits,
      silent,
      [],
      () => new Date(),
      WORKSPACE,
      await networkPolicyRevision(db, WORKSPACE),
    );
    await runtime.llm?.provider
      .complete({
        system: 's',
        prompt: 'p',
        schema: z.object({}),
        schemaName: 'out',
      })
      .catch((reason: unknown) => reason);
    expect(used).toContain('credentialed');
    expect(hits.count).toBeGreaterThan(0);
  });
});

describe('worker runtime refresh on a network policy change', () => {
  const scope: OutboundScope = { kind: 'workspace', workspaceId: WORKSPACE };
  const state: { registry?: RuntimeRegistry } = {};
  beforeAll(() => {
    state.registry = createRuntimeRegistry({
      db,
      env: testEnv(),
      logger: silent,
      now: () => new Date(),
      encryptionKey: undefined,
      maxWorkspaces: REGISTRY_MAX_WORKSPACES,
    });
  });
  const runtime = async (): Promise<Runtime> => {
    if (state.registry === undefined) throw new Error('no registry');
    const admission = await state.registry.forWorkspace(WORKSPACE);
    if (admission.kind !== 'run') throw new Error(admission.kind);
    return admission.runtime;
  };
  const poll = (current: Runtime, type: 'rss' | 'hn') =>
    current.pollers[type]?.({
      source: {
        ...source,
        type,
        config: { url: `http://127.0.0.1:${String(port)}/feed` },
      },
      project,
      budget,
      surgeActive: false,
      signal: new AbortController().signal,
    })?.catch((reason: unknown) => reason);

  it('picks up an approval and a removal at the next operation without a settings change', async () => {
    const settings = await settingsRevision(db, WORKSPACE);
    const [superAdmin] = await db
      .insert(schema.users)
      .values({
        email: 'refresh-super-admin@invented.example',
        passwordHash: 'invented-hash',
        superAdmin: true,
        passwordChangedAt: new Date(),
      })
      .returning({ id: schema.users.id });
    if (superAdmin === undefined) throw new Error('no super admin');
    const authorize = () => Promise.resolve(superAdmin.id);
    const used = await runtime();
    expect(refusalOutcome(await poll(used, 'rss'))).toBe('refused-address');
    expect(await runtime()).toBe(used);

    const approved = await approveNetworkException(
      db,
      {
        scope,
        revision: used.networkRevision,
        scheme: 'http',
        host: '127.0.0.1',
        port,
        address: '127.0.0.1',
        label: 'Local feed',
      },
      new Date(),
      authorize,
    );
    if (approved.status !== 'ok') throw new Error(approved.status);
    expect(refusalOutcome(await poll(used, 'rss'))).toBe('refused-policy');
    expect(refusalOutcome(await poll(used, 'hn'))).toBe('refused-policy');

    const fresh = await runtime();
    expect(fresh).not.toBe(used);
    await poll(fresh, 'rss');
    expect(hits.count).toBeGreaterThan(0);
    expect(refusalOutcome(await poll(fresh, 'hn'))).toBe('refused-unresolved');

    const reached = hits.count;
    const removed = await removeNetworkException(
      db,
      { scope, revision: fresh.networkRevision, id: approved.id },
      new Date(),
      authorize,
    );
    expect(removed.status).toBe('ok');
    const after = await runtime();
    expect(refusalOutcome(await poll(after, 'rss'))).toBe('refused-address');
    expect(hits.count).toBe(reached);
    expect(await settingsRevision(db, WORKSPACE)).toBe(settings);
  });
});
