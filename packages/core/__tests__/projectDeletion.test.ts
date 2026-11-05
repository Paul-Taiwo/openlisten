import { randomBytes } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PROJECT_DELETED } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  destinationConnections,
  oauthApplications,
  oauthIntents,
  projects,
  routes,
  securityEvents,
  sessions,
  sources,
  users,
  workspaces,
} from '../src/db/schema.ts';
import { hideProject } from '../src/deletion/hideProject.ts';
import { saveOAuthApplication } from '../src/oauth/saveOAuthApplication.ts';
import { startDestinationConnect } from '../src/oauth/startDestinationConnect.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { seedLinearRoute } from '../src/testing/seedLinearRoute.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import type { Db, DbTransaction } from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const env = testEnv({ ENCRYPTION_KEY: KEY });
const NOW = new Date('2026-11-05T09:00:00Z');
const LATER = new Date('2026-11-06T09:00:00Z');
const allow = () => Promise.resolve(true);

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;
let actorId: string;
let sessionId: string;
let linearApp: string;
let workspaceId: string;

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  const [user] = await db
    .insert(users)
    .values({
      email: 'owner@example.test',
      passwordHash: 'invented-hash',
      passwordChangedAt: NOW,
    })
    .returning({ id: users.id });
  actorId = user?.id ?? '';
  const [session] = await db
    .insert(sessions)
    .values({ userId: actorId, tokenDigest: 'invented', expiresAt: LATER })
    .returning({ id: sessions.id });
  sessionId = session?.id ?? '';
  await saveOAuthApplication(
    db,
    env,
    {
      provider: 'linear',
      applicationId: null,
      revision: null,
      clientId: 'linear-invented-client',
      clientSecret: 'linear-invented-secret',
      enabled: true,
    },
    { acknowledged: false, actorUserId: actorId, now: NOW, authorize: allow },
  );
  const [app] = await db
    .select({ id: oauthApplications.id })
    .from(oauthApplications);
  linearApp = app?.id ?? '';
});

beforeEach(async () => {
  await db.delete(oauthIntents);
  await db.delete(routes);
  await db.delete(destinationConnections);
  await db.delete(securityEvents);
  await db.delete(workspaces);
  const [row] = await db
    .insert(workspaces)
    .values({ name: 'Northwind' })
    .returning({ id: workspaces.id });
  workspaceId = row?.id ?? '';
});

afterAll(async () => {
  await db.$client.end();
  await database.drop();
});

async function project(kind: 'live' | 'draft' | 'sample' = 'live') {
  const [row] = await db
    .insert(projects)
    .values({
      workspaceId,
      name: 'Zuripay',
      description: 'Payments',
      draft: kind === 'draft',
      sample: kind === 'sample',
    })
    .returning({ id: projects.id });
  if (row === undefined) throw new Error('No project');
  return row.id;
}

const hide = (
  projectId: string,
  options: {
    name?: string | null;
    authorize?: (tx: DbTransaction) => Promise<boolean>;
  } = {},
) =>
  db.transaction((tx) =>
    hideProject(tx, {
      workspaceId,
      projectId,
      actorId,
      now: NOW,
      name: options.name ?? null,
      authorize: options.authorize ?? allow,
    }),
  );

const deletedAt = async (id: string) =>
  (
    await db
      .select({ deletedAt: projects.deletedAt })
      .from(projects)
      .where(eq(projects.id, id))
  )[0]?.deletedAt;

const connect = (
  projectId: string,
  authorize: () => Promise<boolean> = allow,
) =>
  startDestinationConnect(db, env, {
    provider: 'linear',
    projectId,
    actorId,
    sessionId,
    redirectUri: 'https://listen.example.test/callback',
    now: NOW,
    authorize,
  });

function held() {
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered = (): void => undefined;
  const reached = new Promise<void>((resolve) => {
    entered = resolve;
  });
  return { gate, release, reached, entered };
}

async function untilLockWait() {
  for (;;) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if (row !== undefined && row.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('hideProject', () => {
  it('hides a live project by its exact name, stops its sources and audits it', async () => {
    const id = await project();
    await db
      .insert(sources)
      .values({ projectId: id, type: 'hn', config: {}, enabled: true });
    expect(await hide(id, { name: 'zuripay' })).toBe('name');
    expect(await deletedAt(id)).toBeNull();
    expect(await hide(id, { name: 'Zuripay' })).toBe('ok');
    expect(await deletedAt(id)).toEqual(NOW);
    expect(
      await db
        .select({ enabled: sources.enabled })
        .from(sources)
        .where(eq(sources.projectId, id)),
    ).toEqual([{ enabled: false }]);
    expect(
      await db
        .select({
          operation: securityEvents.operation,
          targetId: securityEvents.targetId,
        })
        .from(securityEvents),
    ).toEqual([{ operation: PROJECT_DELETED, targetId: id }]);
    expect(await hide(id, { name: 'Zuripay' })).toBe('missing');
  });

  it('needs no name for a draft or the sample', async () => {
    const draft = await project('draft');
    const sample = await project('sample');
    expect(await hide(draft)).toBe('ok');
    expect(await hide(sample)).toBe('ok');
  });

  it('refuses a failed authority check and a project in another workspace', async () => {
    const id = await project();
    expect(
      await hide(id, {
        name: 'Zuripay',
        authorize: () => Promise.resolve(false),
      }),
    ).toBe('refused');
    const [other] = await db
      .insert(workspaces)
      .values({ name: 'Other' })
      .returning({ id: workspaces.id });
    const [foreign] = await db
      .insert(projects)
      .values({
        workspaceId: other?.id ?? '',
        name: 'Zuripay',
        description: 'Payments',
      })
      .returning({ id: projects.id });
    expect(await hide(foreign?.id ?? '', { name: 'Zuripay' })).toBe('missing');
    expect(await deletedAt(id)).toBeNull();
    expect(await deletedAt(foreign?.id ?? '')).toBeNull();
  });

  it('is blocked only by its own connected destinations', async () => {
    const target = await project();
    const peer = await project();
    await seedLinearRoute(db, KEY, {
      workspaceId,
      projectId: peer,
      applicationId: linearApp,
      accessExpiresAt: LATER,
    });
    expect(await hide(target, { name: 'Zuripay' })).toBe('ok');
    expect(await hide(peer, { name: 'Zuripay' })).toBe('destinations');
    expect(await deletedAt(peer)).toBeNull();
  });

  it('frees the draft slot so a new setup can start', async () => {
    const first = await project('draft');
    await expect(project('draft')).rejects.toThrow();
    expect(await hide(first)).toBe('ok');
    await expect(project('draft')).resolves.toBeTypeOf('string');
  });
});

describe('Connect and project deletion', () => {
  it('refuses Connect once a waiting hide commits', async () => {
    const id = await project();
    const hiding = held();
    const pending = db.transaction(async (tx) => {
      const outcome = await hideProject(tx, {
        workspaceId,
        projectId: id,
        actorId,
        now: NOW,
        name: 'Zuripay',
        authorize: allow,
      });
      hiding.entered();
      await hiding.gate;
      return outcome;
    });
    await hiding.reached;
    const late = connect(id);
    await untilLockWait();
    hiding.release();
    expect(await pending).toBe('ok');
    expect(await late).toEqual({ status: 'refused' });
    expect(await db.select().from(oauthIntents)).toEqual([]);
  });

  it('blocks a hide that waits on Connect', async () => {
    const id = await project();
    const connecting = held();
    const started = connect(id, async () => {
      connecting.entered();
      await connecting.gate;
      return true;
    });
    await connecting.reached;
    const late = hide(id, { name: 'Zuripay' });
    await untilLockWait();
    connecting.release();
    expect((await started).status).toBe('started');
    expect(await late).toBe('connecting');
    expect(await deletedAt(id)).toBeNull();
  });
});
