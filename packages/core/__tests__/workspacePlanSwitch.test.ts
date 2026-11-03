import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createAccountAdmin } from '../src/accounts/createAccountAdmin.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { DEFAULT_PLAN_LIMITS } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { projects, users, workspaces } from '../src/db/schema.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import type { Db } from '../src/types.ts';

const redis = createRedis(loadConfig().REDIS_URL);
const namespace = `test:plan-switch:${randomUUID()}`;
const now = () => new Date('2026-11-03T10:00:00Z');
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;
let actor: string;
let admin: ReturnType<typeof createAccountAdmin>;

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await initializeSettings(db);
  admin = createAccountAdmin({ db, redis, now, namespace });
  const [user] = await db
    .insert(users)
    .values({
      email: 'super@example.test',
      passwordHash: 'unusable',
      passwordChangedAt: now(),
      superAdmin: true,
    })
    .returning({ id: users.id });
  if (user === undefined) throw new Error('No super admin');
  actor = user.id;
});

afterAll(async () => {
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

async function workspace(
  rows: { keywords: number; draft?: boolean; sample?: boolean }[],
) {
  const [created] = await db
    .insert(workspaces)
    .values({ name: `Plan ${randomUUID()}` })
    .returning({ id: workspaces.id });
  if (created === undefined) throw new Error('No workspace');
  for (const row of rows)
    await db.insert(projects).values({
      workspaceId: created.id,
      name: `P ${randomUUID()}`,
      description: 'd',
      keywords: Array.from(
        { length: row.keywords },
        (unused, index) => `term ${String(index)}`,
      ),
      draft: row.draft ?? false,
      sample: row.sample ?? false,
    });
  return created.id;
}

const move = (workspaceId: string, plan: string) =>
  admin.setWorkspacePlan({
    input: { workspaceId, plan },
    authorize: () => Promise.resolve(actor),
  });

const planOf = async (workspaceId: string) =>
  (
    await db
      .select({ plan: workspaces.plan })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
  )[0]?.plan;

describe('Super admin plan switch', () => {
  it('refuses Free while more projects listen than Free allows', async () => {
    const id = await workspace([{ keywords: 2 }, { keywords: 3 }]);
    expect(await move(id, 'free')).toEqual({
      status: 'over-limit',
      plan: 'free',
      projects: 2,
      keywords: 3,
      limits: DEFAULT_PLAN_LIMITS.free,
    });
    expect(await planOf(id)).toBe('unlimited');
  });

  it('refuses Free while a listening project has more keywords than Free allows', async () => {
    const id = await workspace([
      { keywords: DEFAULT_PLAN_LIMITS.free.maxKeywords + 1 },
    ]);
    expect(await move(id, 'free')).toMatchObject({
      status: 'over-limit',
      projects: 1,
      keywords: DEFAULT_PLAN_LIMITS.free.maxKeywords + 1,
    });
    expect(await planOf(id)).toBe('unlimited');
  });

  it('ignores drafts and sample data, and always allows Unlimited', async () => {
    const id = await workspace([
      { keywords: 1 },
      { keywords: 40, draft: true },
      { keywords: 40, sample: true },
    ]);
    expect(await move(id, 'free')).toEqual({ status: 'ok' });
    expect(await planOf(id)).toBe('free');
    await db.insert(projects).values({
      workspaceId: id,
      name: 'Second',
      description: 'd',
    });
    expect(await move(id, 'unlimited')).toEqual({ status: 'ok' });
    expect(await planOf(id)).toBe('unlimited');
  });

  it('clears an idle pause and restarts the idle clock', async () => {
    const id = await workspace([{ keywords: 1 }]);
    await db
      .update(workspaces)
      .set({
        plan: 'free',
        pausedAt: new Date('2026-10-01T00:00:00Z'),
        lastActiveAt: new Date('2026-09-01T00:00:00Z'),
      })
      .where(eq(workspaces.id, id));
    expect(await move(id, 'free')).toEqual({ status: 'ok' });
    const [row] = await db
      .select({
        pausedAt: workspaces.pausedAt,
        lastActiveAt: workspaces.lastActiveAt,
      })
      .from(workspaces)
      .where(eq(workspaces.id, id));
    expect(row).toEqual({ pausedAt: null, lastActiveAt: now() });
  });
});
