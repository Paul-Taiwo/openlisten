import { randomUUID } from 'node:crypto';

import {
  UNVERIFIED_ACCOUNT_MS,
  createDb,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pruneUnverified } from '../src/retention/pruneUnverified.ts';

const { memberships, users, workspaces } = schema;
const CREATED = new Date('2026-11-01T10:00:00Z');
const LATER = new Date(CREATED.getTime() + UNVERIFIED_ACCOUNT_MS + 60_000);
let testDb: TestDatabase;
let db: Db;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

async function pending(createdAt = CREATED) {
  const [user] = await db
    .insert(users)
    .values({
      email: `pending-${randomUUID()}@example.test`,
      passwordHash: 'unusable',
      passwordChangedAt: createdAt,
      superAdmin: false,
      emailVerifiedAt: null,
      createdAt,
    })
    .returning({ id: users.id });
  if (user === undefined) throw new Error('No user');
  return user.id;
}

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

describe('pruneUnverified', () => {
  it('deletes only unconfirmed accounts past the cutoff', async () => {
    const old = await pending();
    const young = await pending(new Date(LATER.getTime() - 60_000));
    expect(await pruneUnverified(db, LATER)).toBe(1);
    const left = (await db.select({ id: users.id }).from(users)).map(
      (row) => row.id,
    );
    expect(left).toContain(young);
    expect(left).not.toContain(old);
  });

  it('skips an account whose confirmation is in flight, keeping the user and its new membership', async () => {
    const userId = await pending();
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const confirming = db.transaction(async (tx) => {
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      const [workspace] = await tx
        .insert(workspaces)
        .values({ name: 'My workspace', plan: 'free' })
        .returning({ id: workspaces.id });
      if (workspace === undefined) throw new Error('No workspace');
      await tx.insert(memberships).values({
        userId,
        workspaceId: workspace.id,
        role: 'owner',
      });
      await tx
        .update(users)
        .set({ emailVerifiedAt: LATER })
        .where(eq(users.id, userId));
      locked();
      await released;
    });
    await ready;
    let finished = false;
    const pruned = pruneUnverified(db, LATER).finally(() => {
      finished = true;
    });
    await untilLockWait(() => finished);
    release();
    const [count] = await Promise.all([pruned, confirming]);
    expect(count).toBe(0);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user?.emailVerifiedAt).toEqual(LATER);
    expect(
      await db
        .select({ role: memberships.role })
        .from(memberships)
        .where(eq(memberships.userId, userId)),
    ).toEqual([{ role: 'owner' }]);
  });
});
