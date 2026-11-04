import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { WORKSPACE_ACTIVITY_MS } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { workspaces } from '../src/db/schema.ts';
import { touchWorkspace } from '../src/plans/touchWorkspace.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type { Db } from '../src/types.ts';

const NOW = new Date('2026-11-03T12:00:00Z');
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
});

afterAll(async () => {
  await db.$client.end();
  await database.drop();
});

async function workspace(lastActiveAt: Date, pausedAt: Date | null = null) {
  const [row] = await db
    .insert(workspaces)
    .values({ name: 'Touched', plan: 'free', lastActiveAt, pausedAt })
    .returning({ id: workspaces.id });
  if (row === undefined) throw new Error('No workspace');
  return row.id;
}

const activity = async (id: string) =>
  (
    await db
      .select({
        lastActiveAt: workspaces.lastActiveAt,
        pausedAt: workspaces.pausedAt,
      })
      .from(workspaces)
      .where(eq(workspaces.id, id))
  )[0];

async function untilLockWait(done: () => boolean) {
  while (!done()) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if (row !== undefined && row.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('touchWorkspace', () => {
  it('resumes a paused workspace and says so once', async () => {
    const id = await workspace(NOW, new Date('2026-10-20T00:00:00Z'));
    expect(await touchWorkspace(db, id, NOW)).toBe(true);
    expect(await activity(id)).toEqual({ lastActiveAt: NOW, pausedAt: null });
    expect(await touchWorkspace(db, id, NOW)).toBe(false);
  });

  it('writes at most once per activity window', async () => {
    const recent = new Date(NOW.getTime() - WORKSPACE_ACTIVITY_MS + 60_000);
    const fresh = await workspace(recent);
    expect(await touchWorkspace(db, fresh, NOW)).toBe(false);
    expect((await activity(fresh))?.lastActiveAt).toEqual(recent);

    const stale = await workspace(
      new Date(NOW.getTime() - WORKSPACE_ACTIVITY_MS - 60_000),
    );
    expect(await touchWorkspace(db, stale, NOW)).toBe(false);
    expect((await activity(stale))?.lastActiveAt).toEqual(NOW);
  });

  it('reports the resume when a pause commits while the touch waits on the row', async () => {
    const id = await workspace(
      new Date(NOW.getTime() - WORKSPACE_ACTIVITY_MS - 60_000),
    );
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const pausing = db.transaction(async (tx) => {
      await tx
        .update(workspaces)
        .set({ pausedAt: NOW })
        .where(eq(workspaces.id, id));
      locked();
      await released;
    });
    await ready;
    let finished = false;
    const touched = touchWorkspace(db, id, NOW).finally(() => {
      finished = true;
    });
    await untilLockWait(() => finished);
    release();
    const [resumed] = await Promise.all([touched, pausing]);

    expect(resumed).toBe(true);
    expect(await activity(id)).toEqual({ lastActiveAt: NOW, pausedAt: null });
  });
});
