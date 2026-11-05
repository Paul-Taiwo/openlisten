import { randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';

import {
  DEFAULT_WORKSPACE_ID,
  createAccounts,
  createDb,
  createRedis,
  loadBootstrapConfig,
  runMigrations,
  schema,
  type DbTransaction,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testPasswordHasher,
} from '@openlisten/core/testing';
import {
  TransactionRollbackError,
  and,
  eq,
  inArray,
  isNull,
  sql,
} from 'drizzle-orm';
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

import { pageScope } from '../lib/auth/pageScope.ts';
import { editCapAction } from '../lib/budget/actions/editCapAction.ts';
import { saveConnectionsAction } from '../lib/connections/actions/saveConnectionsAction.ts';
import { testConnectionAction } from '../lib/connections/actions/testConnectionAction.ts';
import { previewXAction } from '../lib/cost/actions/previewXAction.ts';
import { saveCostAction } from '../lib/cost/actions/saveCostAction.ts';
import { setMentionStateAction } from '../lib/feed/actions/setMentionStateAction.ts';
import { relabelAction } from '../lib/feed/actions/relabelAction.ts';
import { pageProject } from '../lib/projects/pageProject.ts';
import { selectProject } from '../lib/projects/selectProject.ts';
import { saveRouteAction } from '../lib/routes/actions/saveRouteAction.ts';
import { saveRoutesAction } from '../lib/routes/actions/saveRoutesAction.ts';
import { testRouteAction } from '../lib/routes/actions/testRouteAction.ts';
import { loadSampleDataAction } from '../lib/samples/actions/loadSampleDataAction.ts';
import { reserveScopedLimit } from '../lib/server/reserveScopedLimit.ts';
import { saveProjectAction } from '../lib/settings/actions/saveProjectAction.ts';
import { saveSettingsTabAction } from '../lib/settings/actions/saveSettingsTabAction.ts';
import { xQueryAction } from '../lib/settings/actions/xQueryAction.ts';
import { generateSuggestionsAction } from '../lib/setup/generateSuggestionsAction.ts';
import { saveKeywordsAction } from '../lib/setup/saveKeywordsAction.ts';
import { saveProductAction } from '../lib/setup/saveProductAction.ts';
import { saveRegionAction } from '../lib/setup/saveRegionAction.ts';
import { startListeningAction } from '../lib/setup/startListeningAction.ts';
import { acceptSuggestionAction } from '../lib/suggestions/actions/acceptSuggestionAction.ts';
import { dismissSuggestionAction } from '../lib/suggestions/actions/dismissSuggestionAction.ts';
import { suggestionEvidenceAction } from '../lib/suggestions/actions/suggestionEvidenceAction.ts';
import { toggleTheme } from '../lib/theme/toggleTheme.ts';
import { selectWorkspace } from '../lib/workspaces/selectWorkspace.ts';
import {
  PROJECT_COOKIE,
  SESSION_COOKIE,
  THEME_COOKIE,
  WORKSPACE_COOKIE,
} from '../lib/constants.ts';
import type * as Constants from '../lib/constants.ts';

const {
  jar,
  requestHeaders,
  mockAccounts,
  mockConfig,
  mockBudgetGuard,
  mockReserve,
  mockSettle,
  mockResolveLlm,
  mockSuggest,
} = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  requestHeaders: new Headers(),
  mockAccounts: vi.fn(),
  mockConfig: vi.fn(),
  mockBudgetGuard: vi.fn(),
  mockReserve: vi.fn(),
  mockSettle: vi.fn(),
  mockResolveLlm: vi.fn(),
  mockSuggest: vi.fn(),
}));

const { routeTestsKey } = vi.hoisted(() => ({
  routeTestsKey: `web:route-tests:test:${globalThis.crypto.randomUUID()}`,
}));
vi.mock('../lib/constants.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Constants>()),
  ROUTE_TESTS_KEY: routeTestsKey,
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        jar.has(name) ? { value: jar.get(name) } : undefined,
      set: (name: string, value: string) => {
        jar.set(name, value);
      },
      delete: (name: string) => {
        jar.delete(name);
      },
    }),
  headers: () => Promise.resolve(requestHeaders),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock('@openlisten/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/core')>()),
  createBudgetGuard: mockBudgetGuard,
}));
vi.mock('@openlisten/llm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/llm')>()),
  llmCostUsd: () => 0.01,
  resolveLlm: mockResolveLlm,
  suggestKeywords: mockSuggest,
}));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: () => db }));
vi.mock('../lib/server/serverRedis.ts', () => ({ serverRedis: () => redis }));
vi.mock('../lib/server/serverPacks.ts', () => ({
  serverPacks: () => Promise.resolve([]),
}));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

const APP_URL = 'https://openlisten.test';
const LOCK_WAIT_POLLS = 200;
const LOCK_WAIT_POLL_MS = 10;
const config = loadBootstrapConfig();
const redis = createRedis(config.REDIS_URL);
const namespace = `test:workspace-isolation:${randomUUID()}`;
const password = 'invented-isolation-password';
const {
  keywordSuggestions,
  memberships,
  mentions,
  projects,
  routes,
  sessions,
  sources,
  users,
  workspaceSettings,
  adminSettings,
} = schema;
const PRODUCT = {
  name: 'Zuripay',
  website: 'https://zuripay.example',
  description: 'Payments for Nigerian businesses',
  xHandle: '',
};

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let accounts: ReturnType<typeof createAccounts>;
let otherWorkspace: string;
let emptyWorkspace: string;
const people: Record<string, string> = {};
const ids = {
  ownProject: '',
  ownDraft: '',
  foreignProject: '',
  foreignDraft: '',
  ownMention: '',
  foreignMention: '',
  foreignRoute: '',
  foreignSuggestion: '',
};

async function newUser(email: string) {
  const [user] = await db
    .insert(users)
    .values({
      email,
      passwordHash: await testPasswordHasher().hash(password),
      superAdmin: true,
      passwordChangedAt: new Date(),
    })
    .returning({ id: users.id });
  if (user === undefined) throw new Error('user missing');
  people[email] = user.id;
  return user.id;
}

function person(email: string) {
  const id = people[email];
  if (id === undefined) throw new Error(`no fixture user ${email}`);
  return id;
}

async function signInAs(email: string) {
  const session = await accounts.login({ email, password, address: null });
  if (session === null) throw new Error(`sign-in failed for ${email}`);
  jar.clear();
  jar.set(SESSION_COOKIE, session.token);
}

async function setRole(email: string, role: 'owner' | 'admin' | 'member') {
  await db
    .update(memberships)
    .set({ role })
    .where(
      and(
        eq(memberships.userId, person(email)),
        eq(memberships.workspaceId, DEFAULT_WORKSPACE_ID),
      ),
    );
}

async function project(workspaceId: string, name: string, draft: boolean) {
  const [row] = await db
    .insert(projects)
    .values({ workspaceId, name, description: name, draft })
    .returning({ id: projects.id });
  if (row === undefined) throw new Error('project missing');
  await db
    .insert(sources)
    .values({ projectId: row.id, type: 'x', pollIntervalMinutes: 30 });
  return row.id;
}

async function mention(projectId: string) {
  const [row] = await db
    .insert(mentions)
    .values({
      projectId,
      sourceType: 'hn',
      externalId: randomUUID(),
      url: `https://news.ycombinator.com/item?id=${randomUUID()}`,
      author: 'someone',
      text: 'A mention',
      createdAt: new Date(),
      contentHash: randomUUID(),
      label: 'complaint',
      parentLabel: 'complaint',
    })
    .returning({ id: mentions.id });
  if (row === undefined) throw new Error('mention missing');
  return row.id;
}

async function snapshot(workspaceId: string) {
  const owned = await db
    .select()
    .from(projects)
    .where(eq(projects.workspaceId, workspaceId))
    .orderBy(projects.id);
  const projectIds = owned.map((row) => row.id);
  const [ownedSources, ownedMentions, ownedRoutes, ownedSuggestions, stored] =
    await Promise.all([
      db
        .select()
        .from(sources)
        .where(inArray(sources.projectId, projectIds))
        .orderBy(sources.id),
      db
        .select()
        .from(mentions)
        .where(inArray(mentions.projectId, projectIds))
        .orderBy(mentions.id),
      db
        .select()
        .from(routes)
        .where(inArray(routes.projectId, projectIds))
        .orderBy(routes.id),
      db
        .select()
        .from(keywordSuggestions)
        .where(inArray(keywordSuggestions.projectId, projectIds))
        .orderBy(keywordSuggestions.id),
      db
        .select()
        .from(workspaceSettings)
        .where(eq(workspaceSettings.workspaceId, workspaceId)),
    ]);
  return {
    owned,
    ownedSources,
    ownedMentions,
    ownedRoutes,
    ownedSuggestions,
    stored,
  };
}

function holdLock(take: (tx: DbTransaction) => Promise<unknown>) {
  const signals = new EventEmitter();
  const locked = once(signals, 'locked');
  const opened = once(signals, 'open');
  const ending = { abort: false };
  const done = db.transaction(async (tx) => {
    await take(tx);
    signals.emit('locked');
    await opened;
    if (ending.abort) tx.rollback();
  });
  return {
    locked,
    release: async () => {
      signals.emit('open');
      await done;
    },
    abort: async () => {
      ending.abort = true;
      signals.emit('open');
      await expect(done).rejects.toThrow(TransactionRollbackError);
    },
  };
}

async function untilWaitingOnLock() {
  for (let poll = 0; poll < LOCK_WAIT_POLLS; poll += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`,
    );
    if (row !== undefined && row.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_POLL_MS));
  }
  throw new Error('the action never waited on the held lock');
}

function lockDraft(projectId: string) {
  return holdLock((tx) =>
    tx.select().from(projects).where(eq(projects.id, projectId)).for('update'),
  );
}

function refusals(target: {
  project: string;
  draft: string;
  workspace: string;
  mention: string;
  route: string;
  suggestion: string;
}): { name: string; call: () => Promise<unknown>; refusal: unknown }[] {
  const tab = { revision: 0, password: null, set: {}, clear: [] };
  const slack = {
    kind: 'slack',
    webhookUrl: 'https://hooks.slack.com/services/fake',
  };
  const cost = {
    xCapUsd: 1,
    llmBudgetUsd: null,
    pollIntervalMinutes: 45,
    password: null,
  };
  const product = { kind: 'product' as const, product: PRODUCT };
  const free = { hn: true, lobsters: true, rss: [] };
  return [
    {
      name: 'markHandled',
      call: () =>
        setMentionStateAction(target.project, target.mention, 'handled'),
      refusal: { ok: false },
    },
    {
      name: 'relabel',
      call: () => relabelAction(target.project, target.mention, 'bug'),
      refusal: { ok: false },
    },
    {
      name: 'editCap',
      call: () => editCapAction(target.project, 'x', 1, null),
      refusal: 'invalid',
    },
    {
      name: 'saveProject',
      call: () => saveProjectAction(target.project, product),
      refusal: 'invalid',
    },
    {
      name: 'xQuery',
      call: () => xQueryAction(target.project, product),
      refusal: { status: 'invalid' },
    },
    {
      name: 'saveSettingsTab',
      call: () =>
        saveSettingsTabAction(target.project, {
          ...tab,
          sources: null,
          brief: null,
        }),
      refusal: 'failed',
    },
    {
      name: 'saveConnections',
      call: () =>
        saveConnectionsAction(target.draft, { ...tab, sources: free }),
      refusal: 'failed',
    },
    {
      name: 'testConnection',
      call: () =>
        testConnectionAction(
          target.project,
          'github',
          { set: {}, clear: [] },
          password,
        ),
      refusal: 'invalid',
    },
    {
      name: 'saveRoute',
      call: () =>
        saveRouteAction(
          target.project,
          { op: 'remove', id: target.route },
          password,
        ),
      refusal: 'failed',
    },
    {
      name: 'saveRoutes',
      call: () =>
        saveRoutesAction(target.draft, {
          add: null,
          remove: [target.route],
          password,
        }),
      refusal: 'failed',
    },
    {
      name: 'testRoute',
      call: () => testRouteAction(target.project, slack, password),
      refusal: 'unavailable',
    },
    {
      name: 'previewX',
      call: () => previewXAction(target.draft, true, null),
      refusal: { status: 'invalid' },
    },
    {
      name: 'generateSuggestions',
      call: () => generateSuggestionsAction(target.draft),
      refusal: { status: 'failed' },
    },
    {
      name: 'startListening',
      call: () => startListeningAction(target.draft, true),
      refusal: 'failed',
    },
    {
      name: 'saveCost',
      call: () => saveCostAction(target.draft, cost),
      refusal: 'invalid',
    },
    {
      name: 'saveProduct on a draft',
      call: () =>
        saveProductAction(target.draft, DEFAULT_WORKSPACE_ID, PRODUCT),
      refusal: { status: 'invalid' },
    },
    {
      name: 'saveProduct opening a draft',
      call: () => saveProductAction(null, target.workspace, PRODUCT),
      refusal: { status: 'invalid' },
    },
    {
      name: 'saveKeywords',
      call: () => saveKeywordsAction(target.draft, []),
      refusal: { ok: false },
    },
    {
      name: 'saveRegion',
      call: () => saveRegionAction(target.draft, []),
      refusal: { ok: false },
    },
    {
      name: 'acceptSuggestion',
      call: () => acceptSuggestionAction(target.project, target.suggestion),
      refusal: 'invalid',
    },
    {
      name: 'dismissSuggestion',
      call: () => dismissSuggestionAction(target.project, target.suggestion),
      refusal: 'invalid',
    },
    {
      name: 'suggestionEvidence',
      call: () => suggestionEvidenceAction(target.project, target.suggestion),
      refusal: { status: 'missing' },
    },
  ];
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  accounts = createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    namespace,
    now: () => new Date(),
  });
  mockAccounts.mockReturnValue(accounts);
  const [workspace] = await db
    .insert(schema.workspaces)
    .values({ name: 'Ledgerly' })
    .returning({ id: schema.workspaces.id });
  if (workspace === undefined) throw new Error('workspace missing');
  otherWorkspace = workspace.id;
  const [empty] = await db
    .insert(schema.workspaces)
    .values({ name: 'Quietly' })
    .returning({ id: schema.workspaces.id });
  if (empty === undefined) throw new Error('workspace missing');
  emptyWorkspace = empty.id;
  await initializeSettings(db);
  const roles: [string, string, 'owner' | 'admin' | 'member'][] = [
    ['owner@example.test', DEFAULT_WORKSPACE_ID, 'owner'],
    ['admin@example.test', DEFAULT_WORKSPACE_ID, 'admin'],
    ['member@example.test', DEFAULT_WORKSPACE_ID, 'member'],
    ['mixed@example.test', DEFAULT_WORKSPACE_ID, 'member'],
    ['mixed@example.test', otherWorkspace, 'owner'],
    ['twin@example.test', DEFAULT_WORKSPACE_ID, 'owner'],
    ['twin@example.test', otherWorkspace, 'owner'],
    ['stranger@example.test', otherWorkspace, 'owner'],
  ];
  for (const email of new Set(roles.map(([address]) => address)))
    await newUser(email);
  await newUser('loner@example.test');
  await newUser('solo@example.test');
  await db.insert(memberships).values({
    userId: person('solo@example.test'),
    workspaceId: emptyWorkspace,
    role: 'admin',
  });
  await db.insert(memberships).values(
    roles.map(([email, workspaceId, role]) => ({
      userId: person(email),
      workspaceId,
      role,
    })),
  );
  ids.ownProject = await project(DEFAULT_WORKSPACE_ID, 'Zuripay', false);
  ids.ownDraft = await project(DEFAULT_WORKSPACE_ID, 'Draftly', true);
  ids.foreignProject = await project(otherWorkspace, 'Ledgerly', false);
  ids.foreignDraft = await project(otherWorkspace, 'Ledgerly draft', true);
  ids.ownMention = await mention(ids.ownProject);
  ids.foreignMention = await mention(ids.foreignProject);
  const [route] = await db
    .insert(routes)
    .values({
      projectId: ids.foreignProject,
      match: {},
      outputType: 'slack',
      outputConfig: 'v2.sealed.elsewhere',
    })
    .returning({ id: routes.id });
  const [suggestion] = await db
    .insert(keywordSuggestions)
    .values({ projectId: ids.foreignProject, term: 'Ledger', group: 'brand' })
    .returning({ id: keywordSuggestions.id });
  if (route === undefined || suggestion === undefined)
    throw new Error('fixture missing');
  ids.foreignRoute = route.id;
  ids.foreignSuggestion = suggestion.id;
});

beforeEach(() => {
  requestHeaders.set('origin', APP_URL);
  mockConfig.mockReturnValue({ ...config, APP_URL });
  mockSettle.mockResolvedValue(undefined);
  mockReserve.mockResolvedValue({ settle: mockSettle, release: vi.fn() });
  mockBudgetGuard.mockReturnValue({ reserve: mockReserve });
  mockResolveLlm.mockReturnValue({
    status: 'ready',
    setup: { provider: { billedCallsPerRequest: 1 } },
  });
  vi.spyOn(globalThis, 'fetch');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  mockReserve.mockClear();
  mockSettle.mockClear();
  mockSuggest.mockReset();
});

afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  const owned = await redis.keys(`${routeTestsKey}*`);
  if (owned.length > 0) await redis.del(...owned);
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

describe('a workspace owner aiming at another workspace', () => {
  beforeEach(async () => {
    await signInAs('owner@example.test');
  });

  it.each(
    refusals({
      get project() {
        return ids.foreignProject;
      },
      get draft() {
        return ids.foreignDraft;
      },
      get workspace() {
        return otherWorkspace;
      },
      get mention() {
        return ids.foreignMention;
      },
      get route() {
        return ids.foreignRoute;
      },
      get suggestion() {
        return ids.foreignSuggestion;
      },
    }),
  )(
    '$name is refused with no write, reservation or network call',
    async ({ call, refusal }) => {
      const before = await snapshot(otherWorkspace);
      expect(await call()).toEqual(refusal);
      expect(await snapshot(otherWorkspace)).toEqual(before);
      expect(mockReserve).not.toHaveBeenCalled();
      expect(mockSuggest).not.toHaveBeenCalled();
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it('cannot open its pages, so its budget, briefs and suggestions stay unread', async () => {
    for (const capability of ['read', 'manage-project'] as const)
      await expect(pageProject(capability, ids.foreignProject)).rejects.toThrow(
        'not-found',
      );
  });

  it('cannot reach another workspace’s mention through its own project', async () => {
    const before = await snapshot(otherWorkspace);
    expect(
      await setMentionStateAction(
        ids.ownProject,
        ids.foreignMention,
        'handled',
      ),
    ).toEqual({ ok: false });
    expect(
      await relabelAction(ids.ownProject, ids.foreignMention, 'bug'),
    ).toEqual({ ok: false });
    expect(await snapshot(otherWorkspace)).toEqual(before);
  });

  it('ignores a workspace or project cookie it does not belong to', async () => {
    jar.set(WORKSPACE_COOKIE, otherWorkspace);
    jar.set(PROJECT_COOKIE, ids.foreignProject);
    expect((await pageScope('read'))?.workspace.id).toBe(DEFAULT_WORKSPACE_ID);
    expect(await selectWorkspace(otherWorkspace)).toBe(false);
    expect(await selectProject(ids.foreignProject)).toBe(false);
    expect(jar.get(WORKSPACE_COOKIE)).toBe(otherWorkspace);
    expect(jar.get(PROJECT_COOKIE)).toBe(ids.foreignProject);
    expect(await selectProject(ids.ownProject)).toBe(true);
    expect(jar.get(WORKSPACE_COOKIE)).toBe(DEFAULT_WORKSPACE_ID);
    expect(jar.get(PROJECT_COOKIE)).toBe(ids.ownProject);
  });
});

describe('a request from another origin', () => {
  beforeEach(async () => {
    await signInAs('owner@example.test');
    requestHeaders.set('origin', 'https://elsewhere.example');
  });

  it.each(
    refusals({
      get project() {
        return ids.ownProject;
      },
      get draft() {
        return ids.ownDraft;
      },
      workspace: DEFAULT_WORKSPACE_ID,
      get mention() {
        return ids.ownMention;
      },
      route: randomUUID(),
      suggestion: randomUUID(),
    }),
  )('$name is refused before it reads or writes', async ({ call, refusal }) => {
    const before = await snapshot(DEFAULT_WORKSPACE_ID);
    expect(await call()).toEqual(refusal);
    expect(await snapshot(DEFAULT_WORKSPACE_ID)).toEqual(before);
    expect(mockReserve).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('cannot change the workspace, project or theme cookies', async () => {
    requestHeaders.delete('origin');
    const cookiesBefore = new Map(jar);
    expect(await selectWorkspace(DEFAULT_WORKSPACE_ID)).toBe(false);
    expect(await selectProject(ids.ownProject)).toBe(false);
    await toggleTheme();
    requestHeaders.set('origin', 'https://elsewhere.example');
    expect(await selectProject(ids.ownProject)).toBe(false);
    await toggleTheme();
    expect(jar).toEqual(cookiesBefore);
    expect(jar.has(THEME_COOKIE)).toBe(false);
  });
});

describe('who may act', () => {
  it('lets a member triage but not change caps or routes', async () => {
    await signInAs('member@example.test');
    expect(
      await setMentionStateAction(ids.ownProject, ids.ownMention, 'handled'),
    ).toEqual({ ok: true });
    expect(
      await setMentionStateAction(ids.ownProject, ids.ownMention, 'open'),
    ).toEqual({ ok: true });
    expect(await editCapAction(ids.ownProject, 'x', 1, null)).toBe('invalid');
    expect(
      await saveRouteAction(
        ids.ownProject,
        { op: 'remove', id: randomUUID() },
        password,
      ),
    ).toBe('failed');
    expect((await pageScope('read'))?.context.role).toBe('member');
    await expect(pageScope('manage-project')).rejects.toThrow('not-found');
  });

  it('lets an owner lower a cap', async () => {
    await signInAs('owner@example.test');
    await db
      .update(projects)
      .set({ xCapUsd: 10 })
      .where(eq(projects.id, ids.ownProject));
    expect(await editCapAction(ids.ownProject, 'x', 4, null)).toBe('ok');
  });

  it('keeps a signed-in owner authorized after their Super admin flag is removed', async () => {
    await signInAs('owner@example.test');
    await db
      .update(users)
      .set({ superAdmin: false })
      .where(eq(users.id, person('owner@example.test')));
    try {
      expect(
        await setMentionStateAction(ids.ownProject, ids.ownMention, 'handled'),
      ).toEqual({ ok: true });
      expect(await selectWorkspace(DEFAULT_WORKSPACE_ID)).toBe(true);
    } finally {
      await db
        .update(users)
        .set({ superAdmin: true })
        .where(eq(users.id, person('owner@example.test')));
    }
  });

  it('gives a user with no workspace the empty state and no authority', async () => {
    await signInAs('loner@example.test');
    expect(await pageScope('read')).toBeNull();
    expect(
      await setMentionStateAction(ids.ownProject, ids.ownMention, 'handled'),
    ).toEqual({ ok: false });
  });
});

describe('invalid admin settings', () => {
  it('refuses triage and project writes but keeps sign-in and reads', async () => {
    const [adminRow] = await db.select().from(adminSettings);
    if (adminRow === undefined) throw new Error('admin settings missing');
    await signInAs('owner@example.test');
    const before = await snapshot(DEFAULT_WORKSPACE_ID);
    await db.update(adminSettings).set({ value: '{"values":7}' });
    try {
      expect(
        await setMentionStateAction(ids.ownProject, ids.ownMention, 'handled'),
      ).toEqual({ ok: false });
      expect(
        await relabelAction(ids.ownProject, ids.ownMention, 'bug'),
      ).toEqual({ ok: false });
      expect(
        await saveProjectAction(ids.ownProject, {
          kind: 'product',
          product: { ...PRODUCT, name: 'Renamed' },
        }),
      ).toBe('invalid');
      expect(await snapshot(DEFAULT_WORKSPACE_ID)).toEqual(before);
      expect((await pageScope('read'))?.workspace.id).toBe(
        DEFAULT_WORKSPACE_ID,
      );
      expect(await selectProject(ids.ownProject)).toBe(true);
    } finally {
      await db.update(adminSettings).set({ value: adminRow.value });
    }
  });
});

describe('switching workspace', () => {
  it('keeps a member in A from acting on A, and lets them act on B after switching', async () => {
    const key = randomBytes(32).toString('base64');
    vi.stubEnv('ENCRYPTION_KEY', key);
    mockConfig.mockReturnValue({ ...config, APP_URL, ENCRYPTION_KEY: key });
    await signInAs('mixed@example.test');
    jar.set(PROJECT_COOKIE, ids.ownProject);
    expect(await selectWorkspace(otherWorkspace)).toBe(true);
    expect(jar.get(WORKSPACE_COOKIE)).toBe(otherWorkspace);
    expect(jar.has(PROJECT_COOKIE)).toBe(false);
    expect((await pageScope('read'))?.workspace.id).toBe(otherWorkspace);
    expect(await editCapAction(ids.ownProject, 'x', 1, null)).toBe('invalid');
    expect(await editCapAction(ids.foreignProject, 'x', 0, null)).toBe('ok');
    await db
      .update(projects)
      .set({ xCapUsd: null })
      .where(eq(projects.id, ids.foreignProject));
  });

  it('never applies an old form for A to B after an owner of both switches', async () => {
    await signInAs('twin@example.test');
    expect(await selectWorkspace(otherWorkspace)).toBe(true);
    const foreignBefore = await snapshot(otherWorkspace);
    expect(
      await setMentionStateAction(ids.ownProject, ids.ownMention, 'handled'),
    ).toEqual({ ok: true });
    expect(
      await saveProductAction(null, DEFAULT_WORKSPACE_ID, {
        ...PRODUCT,
        name: 'Draftly',
      }),
    ).toEqual({ status: 'ok', projectId: ids.ownDraft });
    expect(await snapshot(otherWorkspace)).toEqual(foreignBefore);
    await setMentionStateAction(ids.ownProject, ids.ownMention, 'open');
  });
});

describe('authority that ends while an action is running', () => {
  afterEach(async () => {
    await setRole('admin@example.test', 'admin');
  });

  it('settles a paid suggestion call but stores nothing once the admin is demoted', async () => {
    await signInAs('admin@example.test');
    mockSuggest.mockResolvedValue({
      suggestions: [{ term: 'Draftly app', group: 'brand' }],
      usage: null,
    });
    expect(await generateSuggestionsAction(ids.ownDraft)).toMatchObject({
      status: 'ok',
    });
    await db
      .delete(keywordSuggestions)
      .where(eq(keywordSuggestions.projectId, ids.ownDraft));
    mockSettle.mockClear();
    mockSuggest.mockImplementation(async () => {
      await setRole('admin@example.test', 'member');
      return {
        suggestions: [{ term: 'Draftly app', group: 'brand' }],
        usage: null,
      };
    });
    expect(await generateSuggestionsAction(ids.ownDraft)).toEqual({
      status: 'failed',
    });
    expect(mockSettle).toHaveBeenCalledTimes(1);
    expect(
      await db
        .select()
        .from(keywordSuggestions)
        .where(eq(keywordSuggestions.projectId, ids.ownDraft)),
    ).toEqual([]);
  });

  it('refuses a draft save that waited on the project lock while the admin was demoted', async () => {
    await signInAs('admin@example.test');
    const choices = [
      { term: 'Draftly', group: 'brand' as const, position: 0, kept: true },
    ];
    const allowed = lockDraft(ids.ownDraft);
    await allowed.locked;
    const control = saveKeywordsAction(ids.ownDraft, choices);
    await untilWaitingOnLock();
    await allowed.release();
    expect(await control).toEqual({ ok: true });
    const before = await snapshot(DEFAULT_WORKSPACE_ID);
    const held = lockDraft(ids.ownDraft);
    await held.locked;
    const pending = saveKeywordsAction(ids.ownDraft, []);
    await untilWaitingOnLock();
    await setRole('admin@example.test', 'member');
    await held.release();
    expect(await pending).toEqual({ ok: false });
    expect(await snapshot(DEFAULT_WORKSPACE_ID)).toEqual(before);
  });

  it('refuses a draft save after its author loses workspace management during the lock wait', async () => {
    await signInAs('admin@example.test');
    const before = await snapshot(DEFAULT_WORKSPACE_ID);
    const held = lockDraft(ids.ownDraft);
    let pending: Promise<unknown> | null = null;
    let settled: PromiseSettledResult<unknown>[] = [];
    try {
      await held.locked;
      pending = saveKeywordsAction(ids.ownDraft, []);
      await untilWaitingOnLock();
      await db
        .update(memberships)
        .set({ role: 'member' })
        .where(eq(memberships.userId, person('admin@example.test')));
    } finally {
      settled = await Promise.allSettled([
        held.release(),
        ...(pending === null ? [] : [pending]),
      ]);
      await db
        .update(memberships)
        .set({ role: 'admin' })
        .where(eq(memberships.userId, person('admin@example.test')));
    }
    expect(settled.map((result) => result.status)).toEqual([
      'fulfilled',
      'fulfilled',
    ]);
    expect(settled[1]).toEqual({ status: 'fulfilled', value: { ok: false } });
    expect(await snapshot(DEFAULT_WORKSPACE_ID)).toEqual(before);
  });

  it('keeps the X interval when the session is revoked while a no-change cap save waits', async () => {
    await signInAs('admin@example.test');
    const before = await snapshot(DEFAULT_WORKSPACE_ID);
    const held = lockDraft(ids.ownDraft);
    await held.locked;
    const pending = saveCostAction(ids.ownDraft, {
      xCapUsd: null,
      llmBudgetUsd: null,
      pollIntervalMinutes: 45,
      password: null,
    });
    await untilWaitingOnLock();
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.userId, person('admin@example.test')),
          isNull(sessions.revokedAt),
        ),
      );
    await held.release();
    expect(await pending).toBe('finished');
    expect(await snapshot(DEFAULT_WORKSPACE_ID)).toEqual(before);
  });
});

describe('a refused draft that raced another draft', () => {
  it('rolls back its own insert when the admin is demoted during the wait', async () => {
    await signInAs('solo@example.test');
    const before = await snapshot(emptyWorkspace);
    const blocker = holdLock((tx) =>
      tx.insert(projects).values({
        workspaceId: emptyWorkspace,
        name: 'Blocker',
        description: 'Blocker',
        draft: true,
      }),
    );
    await blocker.locked;
    const pending = saveProductAction(null, emptyWorkspace, PRODUCT);
    await untilWaitingOnLock();
    await db
      .update(memberships)
      .set({ role: 'member' })
      .where(
        and(
          eq(memberships.userId, person('solo@example.test')),
          eq(memberships.workspaceId, emptyWorkspace),
        ),
      );
    await blocker.abort();
    expect(await pending).toEqual({ status: 'invalid' });
    expect(await snapshot(emptyWorkspace)).toEqual(before);
  });
});

describe('connection and route test limits', () => {
  const ttlOf = (key: string) => redis.ttl(key);

  it('refuses a full workspace without taking a slot from the shared ceiling', async () => {
    const key = `${namespace}:full`;
    await redis.set(`${key}:workspace:${DEFAULT_WORKSPACE_ID}`, '2', 'EX', 60);
    expect(await reserveScopedLimit(key, DEFAULT_WORKSPACE_ID, 2, 60)).toBe(
      false,
    );
    expect(await redis.get(key)).toBeNull();
  });

  it('shares one ceiling across workspaces', async () => {
    const key = `${namespace}:shared`;
    const second = randomUUID();
    const third = randomUUID();
    expect(await reserveScopedLimit(key, second, 2, 60)).toBe(true);
    expect(await reserveScopedLimit(key, second, 2, 60)).toBe(true);
    expect(await reserveScopedLimit(key, third, 2, 60)).toBe(false);
    expect(await redis.get(key)).toBe('2');
    expect(await redis.get(`${key}:workspace:${third}`)).toBeNull();
  });

  it('starts a fresh window with an expiry after the shared window ends', async () => {
    const key = `${namespace}:window`;
    const workspace = randomUUID();
    await redis.set(key, '2', 'EX', 60);
    expect(await reserveScopedLimit(key, workspace, 2, 60)).toBe(false);
    await redis.del(key);
    expect(await reserveScopedLimit(key, workspace, 2, 60)).toBe(true);
    expect(await redis.get(key)).toBe('1');
    expect(await ttlOf(key)).toBeGreaterThan(0);
    expect(await ttlOf(`${key}:workspace:${workspace}`)).toBeGreaterThan(0);
  });
});

describe('sample data', () => {
  async function sampleIn(workspaceId: string) {
    return db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(eq(projects.workspaceId, workspaceId), eq(projects.sample, true)),
      );
  }

  beforeEach(async () => {
    await db
      .delete(projects)
      .where(and(eq(projects.sample, true), eq(projects.draft, false)));
    await db
      .update(memberships)
      .set({ role: 'admin' })
      .where(eq(memberships.userId, person('solo@example.test')));
  });

  it('loads one sample project into the selected workspace only', async () => {
    await signInAs('solo@example.test');
    const loaded = await loadSampleDataAction(emptyWorkspace);
    expect(loaded.status).toBe('ok');
    expect(await loadSampleDataAction(emptyWorkspace)).toEqual(loaded);
    expect(await sampleIn(emptyWorkspace)).toHaveLength(1);
    expect(await loadSampleDataAction(otherWorkspace)).toEqual({
      status: 'refused',
    });
    expect(await sampleIn(otherWorkspace)).toEqual([]);
  });

  it('refuses a member without project management', async () => {
    await signInAs('solo@example.test');
    await db
      .update(memberships)
      .set({ role: 'member' })
      .where(eq(memberships.userId, person('solo@example.test')));
    expect(await loadSampleDataAction(emptyWorkspace)).toEqual({
      status: 'refused',
    });
    expect(await sampleIn(emptyWorkspace)).toEqual([]);
  });

  it('writes nothing when authority ends while the load waits on its lock', async () => {
    await signInAs('solo@example.test');
    let release = (): void => {
      throw new Error('not held');
    };
    let locked = release;
    const released = new Promise<void>((resolve) => {
      release = () => {
        resolve();
      };
    });
    const ready = new Promise<void>((resolve) => {
      locked = () => {
        resolve();
      };
    });
    const holder = db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`sample:${emptyWorkspace}`}, 0))`,
      );
      locked();
      await released;
    });
    let pending: Promise<unknown> = Promise.resolve();
    let settled: PromiseSettledResult<unknown>[] = [];
    try {
      await ready;
      pending = loadSampleDataAction(emptyWorkspace);
      await untilWaitingOnLock();
      await db
        .update(memberships)
        .set({ role: 'member' })
        .where(eq(memberships.userId, person('solo@example.test')));
    } finally {
      release();
      settled = await Promise.allSettled([holder, pending]);
    }
    expect(settled[1]).toEqual({
      status: 'fulfilled',
      value: { status: 'refused' },
    });
    expect(await sampleIn(emptyWorkspace)).toEqual([]);
  });

  it('refuses provider actions for a sample project before any request', async () => {
    await signInAs('solo@example.test');
    const loaded = await loadSampleDataAction(emptyWorkspace);
    if (loaded.status !== 'ok') throw new Error('sample not loaded');
    mockReserve.mockClear();
    expect(await previewXAction(loaded.projectId, true, null)).toEqual({
      status: 'invalid',
    });
    expect(
      await testRouteAction(
        loaded.projectId,
        { kind: 'slack', webhookUrl: 'https://hooks.slack.com/services/fake' },
        password,
      ),
    ).toBe('unavailable');
    expect(mockReserve).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
