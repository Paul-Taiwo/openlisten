import { randomBytes, randomUUID } from 'node:crypto';

import {
  ACCOUNT_SESSION_MS,
  createAccounts,
  createDb,
  createMcpTokens,
  createMembers,
  createPasswordHasher,
  createRedis,
  loadBootstrapConfig,
  runMigrations,
  schema,
  sealSettings,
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
import { pageProject } from '../lib/projects/pageProject.ts';
import { getConnections } from '../lib/connections/queries/getConnections.ts';
import { runtimeConfig } from '../lib/server/runtimeConfig.ts';
import { saveSettingsTabAction } from '../lib/settings/actions/saveSettingsTabAction.ts';
import { briefOn } from '../lib/briefs/briefOn.ts';
import { briefHistory } from '../lib/briefs/briefHistory.ts';
import { changeMembershipAction } from '../lib/members/changeMembershipAction.ts';
import { membersData } from '../lib/members/membersData.ts';
import { getMcpTokens } from '../lib/mcp/queries/getMcpTokens.ts';
import { getOpenSpike } from '../lib/feed/queries/getOpenSpike.ts';
import { revokeMcpTokenAction } from '../lib/mcp/actions/revokeMcpTokenAction.ts';
import { SESSION_COOKIE, WORKSPACE_COOKIE } from '../lib/constants.ts';
import { briefParamsSchema } from '../lib/schemas.ts';
import type { SettingsTabForm } from '../lib/types.ts';

const { jar, rollout, mockAccounts, mockMembers, mockTokens, mockConfig } =
  vi.hoisted(() => ({
    jar: new Map<string, string>(),
    rollout: { enabled: false },
    mockAccounts: vi.fn(),
    mockMembers: vi.fn(),
    mockTokens: vi.fn(),
    mockConfig: vi.fn(),
  }));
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
    Promise.resolve(new Headers({ origin: 'https://m8.example.test' })),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock('../../../packages/core/src/accounts/tenancyEnabled.ts', () => ({
  tenancyEnabled: () => rollout.enabled,
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: () => db }));
vi.mock('../lib/server/serverRedis.ts', () => ({ serverRedis: () => redis }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverMembers.ts', () => ({
  serverMembers: mockMembers,
}));
vi.mock('../lib/server/serverMcpTokens.ts', () => ({
  serverMcpTokens: mockTokens,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));
vi.mock('../lib/server/serverPacks.ts', () => ({
  serverPacks: () => Promise.resolve([]),
}));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}));

const KEY = randomBytes(32).toString('base64');
const OTHER_KEY = randomBytes(32).toString('base64');
const PASSWORD = 'invented-m8-web-password';
const DATE = '2026-10-28';
const namespace = `test:m8-web:${randomUUID()}`;
const env = testEnv({
  ENCRYPTION_KEY: KEY,
  APP_URL: 'https://m8.example.test',
});
const config = loadBootstrapConfig(env);
const redis = createRedis(config.REDIS_URL);
const {
  workspaces,
  workspaceSettings,
  projects,
  sources,
  briefs,
  users,
  memberships,
  sessions,
  invitations,
  mcpTokens,
  securityEvents,
  spikes,
} = schema;
let scratch: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let hash: string;
let dispose = () => Promise.resolve();

interface Fixture {
  workspace: string;
  project: string;
  source: string;
  brief: string;
  user: string;
  session: string;
  invitation: string;
  token: string;
}
let a: Fixture;
let b: Fixture;

async function fixture(name: string): Promise<Fixture> {
  const workspace = randomUUID();
  const project = randomUUID();
  const source = randomUUID();
  const brief = randomUUID();
  const user = randomUUID();
  const session = randomBytes(32).toString('base64url');
  const invitation = randomUUID();
  const token = randomUUID();
  await db.insert(workspaces).values({ id: workspace, name });
  await db.insert(workspaceSettings).values({
    workspaceId: workspace,
    value: sealSettings({ GITHUB_TOKEN: `invented-${name}` }, KEY, workspace),
    options: {},
    revision: 1,
    updatedAt: new Date(),
  });
  await db.insert(users).values({
    id: user,
    email: `${user}@example.test`,
    passwordHash: hash,
    passwordChangedAt: new Date(Date.now() - 60_000),
    superAdmin: true,
  });
  await db
    .insert(memberships)
    .values({ workspaceId: workspace, userId: user, role: 'owner' });
  await db.insert(sessions).values({
    userId: user,
    tokenDigest: accountDigest(session),
    expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
  });
  await db.insert(projects).values({
    id: project,
    workspaceId: workspace,
    name,
    description: `${name} private description`,
    draft: false,
  });
  await db.insert(sources).values({
    id: source,
    projectId: project,
    type: 'hn',
    cursor: `${name}-private-cursor`,
    enabled: true,
  });
  await db.insert(briefs).values({
    id: brief,
    projectId: project,
    date: DATE,
    body: `${name} private body`,
    data: {
      project: { id: project, name },
      date: DATE,
      periodStart: '2026-10-27T00:00:00Z',
      periodEnd: '2026-10-28T00:00:00Z',
      mentionsSeen: 0,
      relevantCount: 0,
      overview: `${name} private overview`,
      groups: [],
      actions: [],
      quiet: true,
    },
  });
  await db.insert(invitations).values({
    id: invitation,
    workspaceId: workspace,
    email: `invite-${name}@example.test`,
    role: 'member',
    invitedBy: user,
    tokenDigest: accountDigest(randomBytes(32).toString('base64url')),
    expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
  });
  await db.insert(mcpTokens).values({
    id: token,
    workspaceId: workspace,
    createdBy: user,
    name: `${name} private token`,
    scopes: ['read'],
    tokenDigest: accountDigest(randomBytes(32).toString('base64url')),
    expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
  });
  return {
    workspace,
    project,
    source,
    brief,
    user,
    session,
    invitation,
    token,
  };
}

function use(person: Fixture) {
  jar.clear();
  jar.set(SESSION_COOKIE, person.session);
  jar.set(WORKSPACE_COOKIE, person.workspace);
}

async function scope(person: Fixture) {
  const page = await pageProject('manage-settings', person.project);
  if (page === null) throw new Error('Missing page scope');
  return page.scope.context;
}

async function stored(person: Fixture) {
  const [row] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, person.workspace));
  if (row === undefined) throw new Error('Missing settings');
  return row;
}

async function snapshot() {
  return {
    settings: await db
      .select()
      .from(workspaceSettings)
      .orderBy(workspaceSettings.workspaceId),
    sources: await db.select().from(sources).orderBy(sources.id),
    briefs: await db.select().from(briefs).orderBy(briefs.id),
    invitations: await db.select().from(invitations).orderBy(invitations.id),
    tokens: await db.select().from(mcpTokens).orderBy(mcpTokens.id),
    audits: await db.select().from(securityEvents).orderBy(securityEvents.id),
  };
}

function form(revision: number): SettingsTabForm {
  return {
    revision,
    password: null,
    set: {},
    clear: [],
    sources: null,
    brief: null,
    briefRoutes: null,
  };
}

beforeAll(async () => {
  scratch = await createTestDatabase();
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
  hash = await createPasswordHasher().hash(PASSWORD);
  await initializeSettings(db, env);
  const options = { db, redis, namespace, now: () => new Date() };
  mockAccounts.mockReturnValue(createAccounts(options));
  mockMembers.mockReturnValue(createMembers(options));
  mockTokens.mockReturnValue(createMcpTokens({ ...options, env }));
});

beforeEach(async () => {
  await db.delete(workspaces);
  await db.delete(users);
  await db.delete(securityEvents);
  a = await fixture('A');
  b = await fixture('B');
  rollout.enabled = false;
  mockConfig.mockReturnValue(config);
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  vi.stubEnv('GITHUB_TOKEN', 'invented-environment-rescue');
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(
    new Error('Unexpected test dispatch'),
  );
  use(a);
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

afterAll(async () => {
  try {
    const keys = await redis.keys(`${namespace}:*`);
    if (keys.length > 0) await redis.del(...keys);
    await redis.quit();
  } finally {
    await dispose();
  }
});

const MODES = [
  { name: 'pre-M9 Super admin', tenant: false, superAdmin: true },
  { name: 'post-M9 ordinary owner fixture', tenant: true, superAdmin: false },
];

describe.each(MODES)('$name', ({ tenant, superAdmin }) => {
  beforeEach(async () => {
    rollout.enabled = tenant;
    await db.update(users).set({ superAdmin });
  });

  it.each(['corrupt', 'copied', 'wrong-key'])(
    'refuses %s settings at web read/write boundaries and keeps the healthy peer usable',
    async (damage) => {
      const peer = await stored(b);
      const ciphertext =
        damage === 'copied'
          ? peer.value
          : damage === 'wrong-key'
            ? sealSettings(
                { GITHUB_TOKEN: 'invented-old-key' },
                OTHER_KEY,
                a.workspace,
              )
            : 'v2.corrupt.opaque.evidence';
      await db
        .update(workspaceSettings)
        .set({ value: ciphertext })
        .where(eq(workspaceSettings.workspaceId, a.workspace));
      const before = await snapshot();
      const context = await scope(a);
      const view = await getConnections(context, a.project);
      expect(view.status).toBe('unreadable');
      expect(view.stored).toEqual([]);
      expect(JSON.stringify(view)).not.toContain('invented-environment-rescue');
      expect(JSON.stringify(view)).not.toContain('invented-B');
      expect((await runtimeConfig(context)).status).toBe('unreadable');
      expect(
        await saveSettingsTabAction(a.project, {
          ...form(1),
          set: { GITHUB_TOKEN: 'invented-replacement' },
          password: PASSWORD,
        }),
      ).toBe('unreadable');
      expect(
        await saveSettingsTabAction(a.project, {
          ...form(1),
          clear: ['GITHUB_TOKEN'],
          password: PASSWORD,
        }),
      ).toBe('unreadable');
      expect(await snapshot()).toEqual(before);

      use(b);
      expect((await getConnections(await scope(b), b.project)).status).toBe(
        'ok',
      );
      expect((await runtimeConfig(await scope(b))).status).toBe('ok');
      expect(
        await saveSettingsTabAction(b.project, {
          ...form(peer.revision),
          set: { GITHUB_TOKEN: 'invented-peer-update' },
          password: PASSWORD,
        }),
      ).toBe('ok');
      const effective = await runtimeConfig(await scope(b));
      expect(
        effective.status === 'ok' ? effective.config.GITHUB_TOKEN : null,
      ).toBe('invented-peer-update');
      expect(await stored(a)).toEqual(
        before.settings.find((row) => row.workspaceId === a.workspace),
      );
      expect((await snapshot()).sources).toEqual(before.sources);
    },
  );

  it('does not treat foreign source/brief IDs as project authority and keeps source changes within the admitted project', async () => {
    const before = await snapshot();
    for (const id of [b.source, b.brief, b.project]) {
      await expect(pageProject('read', id)).rejects.toThrow('not-found');
      expect(await saveSettingsTabAction(id, form(1))).toBe('failed');
    }
    expect(await snapshot()).toEqual(before);
    expect((await getConnections(await scope(a), a.project)).sources.hn).toBe(
      true,
    );
    expect(
      await saveSettingsTabAction(a.project, {
        ...form(1),
        sources: {
          listen: {
            x: false,
            hn: false,
            github: false,
            bluesky: false,
            reddit: false,
            lobsters: false,
          },
          rss: [],
          xPollIntervalMinutes: null,
          xConsent: false,
        },
      }),
    ).toBe('ok');
    const own = await db.select().from(sources).where(eq(sources.id, a.source));
    expect(own[0]?.enabled).toBe(false);
    expect(
      (await db.select().from(sources).where(eq(sources.id, b.source)))[0],
    ).toEqual(before.sources.find((row) => row.id === b.source));
  });

  it('scopes saved brief lookup/history by the admitted project even when dates coincide', async () => {
    const own = await pageProject('read', a.project);
    if (own === null) throw new Error('Missing page');
    const { current } = own.choice;
    if (current === null) throw new Error('Missing project');
    const entry = await briefOn(current.id, DATE);
    expect(entry?.brief.project.id).toBe(a.project);
    expect(JSON.stringify(await briefHistory(current.id))).not.toContain(
      'B private',
    );
    await expect(pageProject('read', b.project)).rejects.toThrow('not-found');
    expect(
      briefParamsSchema.parse({ date: b.brief, project: a.project }).date,
    ).toBeNull();
    expect(await briefOn(a.project, '2026-10-27')).toBeNull();
    use(b);
    const peer = await pageProject('read', b.project);
    if (!peer?.choice.current) throw new Error('Missing peer project');
    expect(
      (await briefOn(peer.choice.current.id, DATE))?.brief.project.id,
    ).toBe(b.project);
    expect(
      JSON.stringify(await briefHistory(peer.choice.current.id)),
    ).not.toContain('A private');
  });

  it('shows an open pile-on only on its own admitted project', async () => {
    const now = new Date();
    await db.delete(spikes).where(eq(spikes.projectId, b.project));
    await db.insert(spikes).values({
      projectId: b.project,
      detectedAt: now,
      cooldownUntil: new Date(now.getTime() + 60_000),
      alert: {
        project: { id: b.project, name: 'B' },
        detectedAt: now,
        windowMinutes: 60,
        mentions: 12,
        authors: 9,
        weightedCount: 12,
        baselinePerWindow: 1,
        founderTags: 0,
        labelCounts: [],
        topPosts: [],
        surge: null,
      },
    });
    const own = await pageProject('read', a.project);
    if (!own?.choice.current) throw new Error('Missing project');
    expect(await getOpenSpike(own.choice.current.id, now)).toBeNull();
    await expect(pageProject('read', b.project)).rejects.toThrow('not-found');
    use(b);
    const peer = await pageProject('read', b.project);
    if (!peer?.choice.current) throw new Error('Missing peer project');
    expect((await getOpenSpike(peer.choice.current.id, now))?.mentions).toBe(
      12,
    );
  });

  it('refuses a foreign invitation ID in an owned workspace on mutation and no-op paths', async () => {
    const before = await snapshot();
    const call = (id: string, workspace = a.workspace) =>
      changeMembershipAction({
        kind: 'revoke',
        workspaceId: workspace,
        invitationId: id,
        password: PASSWORD,
      });
    expect(await call(b.invitation)).toEqual({ status: 'invalid' });
    expect(await call(randomUUID())).toEqual({ status: 'invalid' });
    expect(await call(b.invitation, b.workspace)).toEqual({
      status: 'forbidden',
    });
    await expect(membersData(b.workspace)).rejects.toThrow('not-found');
    expect(JSON.stringify(await membersData(a.workspace))).not.toContain(
      'invite-B',
    );
    expect(await snapshot()).toEqual(before);
    expect(await call(a.invitation)).toEqual({ status: 'ok' });
    expect(await call(a.invitation)).toEqual({ status: 'invalid' });
    expect(
      (
        await db
          .select()
          .from(invitations)
          .where(eq(invitations.id, b.invitation))
      )[0],
    ).toEqual(before.invitations.find((row) => row.id === b.invitation));
  });

  it('refuses a foreign token ID in an owned workspace and lists only owned token metadata', async () => {
    const before = await snapshot();
    const call = (id: string, workspace = a.workspace) =>
      revokeMcpTokenAction(workspace, { tokenId: id });
    expect(await call(b.token)).toEqual({ status: 'missing' });
    expect(await call(randomUUID())).toEqual({ status: 'missing' });
    expect(await call(b.token, b.workspace)).toEqual({ status: 'forbidden' });
    await expect(getMcpTokens(b.workspace)).rejects.toThrow('not-found');
    const view = await getMcpTokens(a.workspace);
    expect(view.tokens.map((token) => token.id)).toEqual([a.token]);
    expect(JSON.stringify(view)).not.toContain('B private');
    expect(await snapshot()).toEqual(before);
    expect(await call(a.token)).toEqual({ status: 'ok' });
    expect(await call(a.token)).toEqual({ status: 'ok' });
    expect(
      (await db.select().from(mcpTokens).where(eq(mcpTokens.id, b.token)))[0],
    ).toEqual(before.tokens.find((row) => row.id === b.token));
  });
});
