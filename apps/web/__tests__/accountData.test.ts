import { randomBytes, randomUUID } from 'node:crypto';

import {
  ACCOUNT_SESSION_MS,
  createAccounts,
  createDb,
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
  testPasswordHasher,
} from '@openlisten/core/testing';
import { and, eq } from 'drizzle-orm';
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
import { deleteAccountAction } from '../lib/accounts/actions/deleteAccountAction.ts';
import { getAccountExport } from '../lib/accounts/queries/getAccountExport.ts';
import { SESSION_COOKIE, WORKSPACE_COOKIE } from '../lib/constants.ts';
import { deleteProjectAction } from '../lib/projects/actions/deleteProjectAction.ts';
import { deleteWorkspaceAction } from '../lib/workspaces/actions/deleteWorkspaceAction.ts';

const { jar, mockAccounts, mockConfig } = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  mockAccounts: vi.fn(),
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
      delete: (name: string) => jar.delete(name),
    }),
  headers: () =>
    Promise.resolve(new Headers({ origin: 'https://data.example.test' })),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: () => db }));
vi.mock('../lib/server/serverRedis.ts', () => ({ serverRedis: () => redis }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}));

const KEY = randomBytes(32).toString('base64');
const PASSWORD = 'invented-data-password';
const namespace = `test:account-data:${randomUUID()}`;
const env = testEnv({
  ENCRYPTION_KEY: KEY,
  APP_URL: 'https://data.example.test',
});
const config = loadBootstrapConfig(env);
const redis = createRedis(config.REDIS_URL);
const {
  memberships,
  mentions,
  projects,
  sessions,
  sources,
  users,
  workspaceSettings,
  workspaces,
} = schema;
let scratch: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let hash: string;

interface Person {
  user: string;
  session: string;
  workspace: string;
  project: string;
}
let ada: Person;
let bea: Person;

async function person(name: string): Promise<Person> {
  const user = randomUUID();
  const workspace = randomUUID();
  const project = randomUUID();
  const session = randomBytes(32).toString('base64url');
  await db.insert(workspaces).values({ id: workspace, name });
  await db.insert(workspaceSettings).values({
    workspaceId: workspace,
    value: sealSettings(
      { GITHUB_TOKEN: `invented-${name}-key` },
      KEY,
      workspace,
    ),
    options: {},
    revision: 1,
    updatedAt: new Date(),
  });
  await db.insert(users).values({
    id: user,
    email: `${name}@example.test`,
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
    name: `${name} project`,
    description: `${name} description`,
    keywords: [`${name}-keyword`],
  });
  await db.insert(sources).values({
    projectId: project,
    type: 'github',
    config: { token: `invented-${name}-source-token` },
    cursor: `${name}-cursor`,
  });
  await db.insert(mentions).values({
    projectId: project,
    sourceType: 'hn',
    externalId: name,
    url: `https://example.test/${name}`,
    text: `${name} public post`,
    createdAt: new Date(),
    contentHash: name,
  });
  return { user, session, workspace, project };
}

function use(who: Person) {
  jar.clear();
  jar.set(SESSION_COOKIE, who.session);
  jar.set(WORKSPACE_COOKIE, who.workspace);
}

const deletedOf = async (id: string) =>
  (
    await db
      .select({ deletedAt: projects.deletedAt })
      .from(projects)
      .where(eq(projects.id, id))
  )[0]?.deletedAt ?? null;

const statusOf = async (id: string) =>
  (
    await db
      .select({ status: workspaces.status })
      .from(workspaces)
      .where(eq(workspaces.id, id))
  )[0]?.status;

beforeAll(async () => {
  scratch = await createTestDatabase();
  await runMigrations(scratch.url);
  db = createDb(scratch.url);
  hash = await testPasswordHasher().hash(PASSWORD);
  await initializeSettings(db, env);
  mockAccounts.mockReturnValue(
    createAccounts({
      passwords: testPasswordHasher(),
      db,
      redis,
      namespace,
      now: () => new Date(),
    }),
  );
});

beforeEach(async () => {
  await db.delete(workspaces);
  await db.delete(users);
  ada = await person('ada');
  bea = await person('bea');
  await db
    .insert(memberships)
    .values({ workspaceId: bea.workspace, userId: ada.user, role: 'member' });
  mockConfig.mockReturnValue(config);
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  use(ada);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  try {
    const keys = await redis.keys(`${namespace}:*`);
    if (keys.length > 0) await redis.del(...keys);
    await redis.quit();
  } finally {
    await db.$client.end();
    await scratch.drop();
  }
});

describe('account export', () => {
  it('exports only owned workspaces and no secrets', async () => {
    const data = await getAccountExport(new Date());
    expect(data?.workspaces.map((item) => item.id)).toEqual([ada.workspace]);
    expect(data?.memberships).toHaveLength(2);
    const text = JSON.stringify(data);
    expect(text).toContain('ada public post');
    expect(text).toContain('ada-keyword');
    expect(text).not.toContain('bea public post');
    expect(text).not.toContain('invented-ada-key');
    expect(text).not.toContain('invented-ada-source-token');
    expect(text).not.toContain('ada-cursor');
    expect(text).not.toContain(hash);
  });

  it('drops a workspace once the user stops owning it', async () => {
    await db
      .update(memberships)
      .set({ role: 'admin' })
      .where(eq(memberships.userId, ada.user));
    expect((await getAccountExport(new Date()))?.workspaces).toEqual([]);
  });

  it('returns nothing without a live session', async () => {
    jar.clear();
    expect(await getAccountExport(new Date())).toBeNull();
  });
});

describe('deleteWorkspaceAction', () => {
  it('refuses a workspace the user does not own', async () => {
    expect(
      await deleteWorkspaceAction(bea.workspace, {
        password: PASSWORD,
        confirmName: 'bea',
      }),
    ).toEqual({ status: 'forbidden' });
    expect(await statusOf(bea.workspace)).toBe('active');
  });

  it('refuses a wrong password or name', async () => {
    expect(
      await deleteWorkspaceAction(ada.workspace, {
        password: 'wrong',
        confirmName: 'ada',
      }),
    ).toEqual({ status: 'password' });
    expect(
      await deleteWorkspaceAction(ada.workspace, {
        password: PASSWORD,
        confirmName: 'Ada',
      }),
    ).toEqual({ status: 'name' });
    expect(await statusOf(ada.workspace)).toBe('active');
  });

  it('hides only the owned workspace', async () => {
    expect(
      await deleteWorkspaceAction(ada.workspace, {
        password: PASSWORD,
        confirmName: 'ada',
      }),
    ).toEqual({ status: 'ok' });
    expect(await statusOf(ada.workspace)).toBe('deleting');
    expect(await statusOf(bea.workspace)).toBe('active');
  });
});

describe('deleteProjectAction', () => {
  const remove = (who: Person, password = PASSWORD) =>
    deleteProjectAction(who.project, {
      password,
      confirmName: `${who === ada ? 'ada' : 'bea'} project`,
    });

  it('refuses a member', async () => {
    expect(await remove(bea)).toEqual({ status: 'forbidden' });
    expect(await deletedOf(bea.project)).toBeNull();
  });

  it('lets an admin delete with the password, then the project is gone', async () => {
    await db
      .update(memberships)
      .set({ role: 'admin' })
      .where(
        and(
          eq(memberships.workspaceId, bea.workspace),
          eq(memberships.userId, ada.user),
        ),
      );
    expect(await remove(bea, 'wrong')).toEqual({ status: 'password' });
    expect(await deletedOf(bea.project)).toBeNull();
    expect(await remove(bea)).toEqual({ status: 'ok' });
    expect(await deletedOf(bea.project)).not.toBeNull();
    expect(await deletedOf(ada.project)).toBeNull();
    expect(await remove(bea)).toEqual({ status: 'forbidden' });
  });

  it('lets an owner delete their own project', async () => {
    expect(await remove(ada)).toEqual({ status: 'ok' });
    expect(await deletedOf(ada.project)).not.toBeNull();
  });
});

describe('deleteAccountAction', () => {
  it('refuses a wrong password', async () => {
    expect(await deleteAccountAction({ password: 'wrong' })).toEqual({
      status: 'password',
    });
    expect(await db.select().from(users)).toHaveLength(2);
  });

  it('deletes the account, hides the solo workspace and signs out', async () => {
    expect(await deleteAccountAction({ password: PASSWORD })).toEqual({
      status: 'ok',
    });
    expect(await db.select().from(users).where(eq(users.id, ada.user))).toEqual(
      [],
    );
    expect(await statusOf(ada.workspace)).toBe('deleting');
    expect(await statusOf(bea.workspace)).toBe('active');
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });
});
