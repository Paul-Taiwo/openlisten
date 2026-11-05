import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { authorizeWorkspace } from '../src/accounts/authorizeWorkspace.ts';
import { ACCOUNT_DELETED, WORKSPACE_DELETED } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  destinationConnections,
  destinationRequests,
  memberships,
  oauthApplications,
  oauthIntents,
  projects,
  routes,
  securityEvents,
  sessions,
  users,
  workspaces,
} from '../src/db/schema.ts';
import { deleteAccount } from '../src/deletion/deleteAccount.ts';
import { hideWorkspace } from '../src/deletion/hideWorkspace.ts';
import { recordProviderCleanup } from '../src/oauth/recordProviderCleanup.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { seedLinearRoute } from '../src/testing/seedLinearRoute.ts';
import type { Db, SessionPrincipal } from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const NOW = new Date('2026-11-04T09:00:00Z');
const LATER = new Date('2026-11-05T09:00:00Z');
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;
let linearApp: string;
let discordApp: string;

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  const apps = await db
    .insert(oauthApplications)
    .values([
      { provider: 'linear', generation: 1, enabled: true, secrets: 'sealed' },
      { provider: 'discord', generation: 1, enabled: true, secrets: 'sealed' },
    ])
    .returning({
      id: oauthApplications.id,
      provider: oauthApplications.provider,
    });
  linearApp = apps.find((app) => app.provider === 'linear')?.id ?? '';
  discordApp = apps.find((app) => app.provider === 'discord')?.id ?? '';
});

beforeEach(async () => {
  await db.delete(destinationRequests);
  await db.delete(routes);
  await db.delete(destinationConnections);
  await db.delete(oauthIntents);
  await db.execute(sql`delete from provider_cleanup`);
  await db.delete(securityEvents);
  await db.delete(workspaces);
  await db.delete(users);
});

afterAll(async () => {
  await db.$client.end();
  await database.drop();
});

async function person(superAdmin = false) {
  const [user] = await db
    .insert(users)
    .values({
      email: `${randomUUID()}@example.test`,
      passwordHash: 'invented-hash',
      passwordChangedAt: NOW,
      superAdmin,
    })
    .returning({ id: users.id });
  if (user === undefined) throw new Error('No user');
  const [session] = await db
    .insert(sessions)
    .values({
      userId: user.id,
      tokenDigest: randomBytes(32).toString('hex'),
      expiresAt: LATER,
    })
    .returning({ id: sessions.id });
  if (session === undefined) throw new Error('No session');
  const principal: SessionPrincipal = {
    kind: 'session',
    userId: user.id,
    sessionId: session.id,
    superAdmin,
  };
  return principal;
}

async function workspace(
  name: string,
  members: [SessionPrincipal, 'owner' | 'admin' | 'member'][],
) {
  const [row] = await db
    .insert(workspaces)
    .values({ name })
    .returning({ id: workspaces.id });
  if (row === undefined) throw new Error('No workspace');
  for (const [member, role] of members)
    await db
      .insert(memberships)
      .values({ workspaceId: row.id, userId: member.userId, role });
  const [project] = await db
    .insert(projects)
    .values({ workspaceId: row.id, name, description: name })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('No project');
  return { id: row.id, projectId: project.id };
}

const statusOf = async (id: string) =>
  (
    await db
      .select({ status: workspaces.status, deletedBy: workspaces.deletedBy })
      .from(workspaces)
      .where(eq(workspaces.id, id))
  )[0];

const hide = (
  id: string,
  actor: SessionPrincipal,
  options: { name?: string | null; authorize?: () => Promise<boolean> } = {},
) =>
  db.transaction((tx) =>
    hideWorkspace(tx, {
      workspaceId: id,
      actorId: actor.userId,
      now: NOW,
      name: options.name ?? null,
      authorize: options.authorize ?? (() => Promise.resolve(true)),
    }),
  );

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

function held() {
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release };
}

describe('hideWorkspace', () => {
  it('hides the workspace, records who and audits it', async () => {
    const owner = await person();
    const target = await workspace('Northwind', [[owner, 'owner']]);
    expect(await hide(target.id, owner, { name: 'Northwind' })).toBe('ok');
    expect(await statusOf(target.id)).toEqual({
      status: 'deleting',
      deletedBy: owner.userId,
    });
    const audit = await db
      .select({ operation: securityEvents.operation })
      .from(securityEvents)
      .where(eq(securityEvents.workspaceId, target.id));
    expect(audit).toEqual([{ operation: WORKSPACE_DELETED }]);
    expect(await hide(target.id, owner)).toBe('missing');
  });

  it('refuses a mismatched name or a failed authority check and changes nothing', async () => {
    const owner = await person();
    const target = await workspace('Northwind', [[owner, 'owner']]);
    expect(await hide(target.id, owner, { name: 'northwind' })).toBe('name');
    expect(
      await hide(target.id, owner, {
        authorize: () => Promise.resolve(false),
      }),
    ).toBe('refused');
    expect((await statusOf(target.id))?.status).toBe('active');
  });

  it('refuses while a destination is connected', async () => {
    const owner = await person();
    const target = await workspace('Northwind', [[owner, 'owner']]);
    await seedLinearRoute(db, KEY, {
      workspaceId: target.id,
      projectId: target.projectId,
      applicationId: linearApp,
      accessExpiresAt: LATER,
    });
    expect(await hide(target.id, owner)).toBe('destinations');
    expect((await statusOf(target.id))?.status).toBe('active');
  });

  it('refuses while a Linear request is unresolved on a disconnected connection', async () => {
    const owner = await person();
    const target = await workspace('Northwind', [[owner, 'owner']]);
    const seeded = await seedLinearRoute(db, KEY, {
      workspaceId: target.id,
      projectId: target.projectId,
      applicationId: linearApp,
      accessExpiresAt: LATER,
    });
    await db.insert(destinationRequests).values({
      owner: randomUUID(),
      connectionId: seeded.connectionId,
      projectId: target.projectId,
      routeId: seeded.routeId,
      generation: 1,
      connectionRevision: 1,
      applicationId: linearApp,
      operation: 'issue-create',
      issueId: randomUUID(),
      state: 'running',
      admittedAt: NOW,
      deadlineAt: LATER,
      result: null,
    });
    await db.delete(routes).where(eq(routes.id, seeded.routeId));
    await db
      .update(destinationConnections)
      .set({
        state: 'disconnected',
        disconnectedAt: NOW,
        credentials: null,
        accessExpiresAt: null,
      })
      .where(eq(destinationConnections.id, seeded.connectionId));
    expect(await hide(target.id, owner)).toBe('linear');
  });

  it('refuses while a destination is still connecting', async () => {
    const owner = await person();
    const target = await workspace('Northwind', [[owner, 'owner']]);
    await db.insert(oauthIntents).values({
      stateDigest: createHash('sha256').update(randomUUID()).digest('hex'),
      applicationId: linearApp,
      applicationRevision: 1,
      actorId: owner.userId,
      projectId: target.projectId,
      routeId: randomUUID(),
      redirectUri: 'https://app.example.test/callback',
      payload: 'sealed',
      expiresAt: LATER,
      createdAt: NOW,
    });
    expect(await hide(target.id, owner)).toBe('connecting');
  });

  it('refuses while a Discord webhook deletion is pending', async () => {
    const owner = await person();
    const target = await workspace('Northwind', [[owner, 'owner']]);
    await db.transaction((tx) =>
      recordProviderCleanup(tx, KEY, {
        provider: 'discord',
        applicationId: discordApp,
        projectId: target.projectId,
        sourceKind: 'connection',
        sourceId: randomUUID(),
        sourceGeneration: 1,
        payload: {
          operation: 'discord-webhook-delete',
          webhookId: '1234',
          webhookToken: 'invented-token',
        },
        target: 'Channel 1',
        now: NOW,
      }),
    );
    expect(await hide(target.id, owner)).toBe('cleanup');
  });

  it('checks authority after waiting for an admitted action, not before', async () => {
    const owner = await person();
    const target = await workspace('Northwind', [[owner, 'owner']]);
    const admitted = held();
    let authorized: boolean | null = null;
    const action = db.transaction(async (tx) => {
      authorized =
        (await authorizeWorkspace(tx, owner, target.id, 'read', NOW)) !== null;
      await admitted.gate;
    });
    let live = true;
    const pending = hide(target.id, owner, {
      authorize: () => Promise.resolve(live),
    });
    await untilLockWait();
    expect(authorized).toBe(true);
    live = false;
    admitted.release();
    await action;
    expect(await pending).toBe('refused');
    expect((await statusOf(target.id))?.status).toBe('active');
  });

  it('turns away an action that waits on the hide once it commits', async () => {
    const owner = await person();
    const target = await workspace('Northwind', [[owner, 'owner']]);
    const hiding = held();
    const pending = db.transaction(async (tx) => {
      const outcome = await hideWorkspace(tx, {
        workspaceId: target.id,
        actorId: owner.userId,
        now: NOW,
        name: null,
        authorize: () => Promise.resolve(true),
      });
      await hiding.gate;
      return outcome;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const late = db.transaction((tx) =>
      authorizeWorkspace(tx, owner, target.id, 'manage-routes', NOW),
    );
    await untilLockWait();
    hiding.release();
    expect(await pending).toBe('ok');
    expect(await late).toBeNull();
  });
});

describe('deleteAccount', () => {
  const remove = (actor: SessionPrincipal, allowed = true) =>
    deleteAccount(db, {
      userId: actor.userId,
      now: NOW,
      authorize: () => Promise.resolve(allowed),
    });

  it('deletes the user, hides their solo workspace and leaves shared ones', async () => {
    const leaving = await person();
    const staying = await person();
    const solo = await workspace('Solo', [[leaving, 'owner']]);
    const shared = await workspace('Shared', [
      [leaving, 'owner'],
      [staying, 'owner'],
    ]);
    expect(await remove(leaving)).toEqual({ status: 'ok' });
    expect(
      await db.select().from(users).where(eq(users.id, leaving.userId)),
    ).toEqual([]);
    expect(await statusOf(solo.id)).toEqual({
      status: 'deleting',
      deletedBy: null,
    });
    expect((await statusOf(shared.id))?.status).toBe('active');
    expect(
      await db
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(eq(memberships.workspaceId, shared.id)),
    ).toEqual([{ userId: staying.userId }]);
    const audit = await db
      .select({ targetId: securityEvents.targetId })
      .from(securityEvents)
      .where(eq(securityEvents.operation, ACCOUNT_DELETED));
    expect(audit).toEqual([{ targetId: leaving.userId }]);
  });

  it('refuses the last enabled owner of a shared workspace', async () => {
    const leaving = await person();
    const disabled = await person();
    const member = await person();
    await db
      .update(users)
      .set({ disabledAt: NOW })
      .where(eq(users.id, disabled.userId));
    await workspace('Shared', [
      [leaving, 'owner'],
      [disabled, 'owner'],
      [member, 'member'],
    ]);
    expect(await remove(leaving)).toEqual({
      status: 'last-owner',
      workspace: 'Shared',
    });
    expect(
      await db.select().from(users).where(eq(users.id, leaving.userId)),
    ).toHaveLength(1);
  });

  it('lets a non-owner leave a shared workspace', async () => {
    const owner = await person();
    const leaving = await person();
    const shared = await workspace('Shared', [
      [owner, 'owner'],
      [leaving, 'admin'],
    ]);
    expect(await remove(leaving)).toEqual({ status: 'ok' });
    expect((await statusOf(shared.id))?.status).toBe('active');
  });

  it('refuses the last super admin', async () => {
    const admin = await person(true);
    expect(await remove(admin)).toEqual({ status: 'last-super-admin' });
  });

  it('refuses a failed authority check', async () => {
    const leaving = await person();
    expect(await remove(leaving, false)).toEqual({ status: 'refused' });
  });

  it('rolls everything back when a later solo workspace is blocked', async () => {
    const leaving = await person();
    const first = await workspace('First', [[leaving, 'owner']]);
    const second = await workspace('Second', [[leaving, 'owner']]);
    const blocked = first.id > second.id ? first : second;
    await seedLinearRoute(db, KEY, {
      workspaceId: blocked.id,
      projectId: blocked.projectId,
      applicationId: linearApp,
      accessExpiresAt: LATER,
    });
    const outcome = await remove(leaving);
    expect(outcome.status).toBe('destinations');
    expect((await statusOf(first.id))?.status).toBe('active');
    expect((await statusOf(second.id))?.status).toBe('active');
    expect(
      await db
        .select()
        .from(securityEvents)
        .where(
          and(
            eq(securityEvents.operation, ACCOUNT_DELETED),
            eq(securityEvents.targetId, leaving.userId),
          ),
        ),
    ).toEqual([]);
  });
});
