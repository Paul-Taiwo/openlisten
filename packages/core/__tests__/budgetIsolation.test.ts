import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BudgetExceededError } from '../src/budget/budgetExceededError.ts';
import { createBudgetGuard } from '../src/budget/createBudgetGuard.ts';
import { getSpend } from '../src/budget/getSpend.ts';
import { pruneReservations } from '../src/budget/pruneReservations.ts';
import { recoverReservations } from '../src/budget/recoverReservations.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  budgetReservations,
  budgets,
  projects,
  workspaces,
} from '../src/db/schema.ts';
import { createLogger } from '../src/logger/createLogger.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type { Db, TestDatabase } from '../src/types.ts';

const NOW = new Date('2026-10-11T00:00:00Z');
const MONTH = '2026-10';
const OLD = new Date('2025-01-15T00:00:00Z');
const CAP_USD = 1;
const LOCK_WAIT_MS = 5000;
const rule = { defaultUsd: CAP_USD, maxUsd: 100 };
const logger = createLogger({ name: 'test', level: 'silent' });
const search = (worstCaseUsd: number) => ({
  worstCaseUsd,
  queryKey: 'q',
  operation: 'x-recent-search' as const,
});
let db: Db;
let holder: Db;
let dispose = () => Promise.resolve();

beforeAll(async () => {
  const testDb: TestDatabase = await createTestDatabase();
  dispose = testDb.drop;
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  holder = createDb(testDb.url);
  dispose = async () => {
    try {
      await Promise.all([holder.$client.end(), db.$client.end()]);
    } finally {
      await testDb.drop();
    }
  };
});

afterAll(async () => {
  await dispose();
});

async function workspaceProjects() {
  const [a, b] = await db
    .insert(workspaces)
    .values([{ name: 'Budget A' }, { name: 'Budget B' }])
    .returning({ id: workspaces.id });
  if (a === undefined || b === undefined) throw new Error('No workspaces');
  const ids = { a: randomUUID(), b: randomUUID() };
  await db.insert(projects).values([
    { id: ids.a, workspaceId: a.id, name: 'A', description: 'A' },
    { id: ids.b, workspaceId: b.id, name: 'B', description: 'B' },
  ]);
  return ids;
}

function guard(projectId: string, clock: () => Date = () => NOW) {
  return createBudgetGuard({
    db,
    projectId,
    provider: 'x',
    cap: rule,
    warningPercent: 80,
    now: clock,
    logger,
  });
}

async function state(projectId: string) {
  return {
    buckets: await db
      .select()
      .from(budgets)
      .where(eq(budgets.projectId, projectId))
      .orderBy(budgets.id),
    reservations: await db
      .select()
      .from(budgetReservations)
      .where(eq(budgetReservations.projectId, projectId))
      .orderBy(budgetReservations.id),
  };
}

describe('paid reservations across two workspaces', () => {
  it('lets B admit under its own cap while A has reserved all of its own, and leaves B unchanged when A settles', async () => {
    const ids = await workspaceProjects();
    const fullA = await guard(ids.a).reserve(search(CAP_USD));
    await expect(guard(ids.a).reserve(search(0.01))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    const b = await guard(ids.b).reserve(search(0.9));
    const peer = await state(ids.b);
    expect(peer).toMatchObject({
      buckets: [{ spentUsd: 0, capUsd: CAP_USD }],
      reservations: [{ state: 'open', basis: null, worstMicros: 900_000 }],
    });
    await fullA.settle(CAP_USD, 'reported');
    expect(await state(ids.b)).toEqual(peer);
    expect(await getSpend(db, ids.b, 'x', NOW, rule)).toMatchObject({
      spentUsd: 0,
      reservedUsd: 0.9,
    });
    expect((await state(ids.a)).buckets).toMatchObject([
      { spentUsd: CAP_USD, capUsd: CAP_USD },
    ]);
    await b.release();
  });

  it(
    'admits B while another connection holds A’s budget row',
    async () => {
      const ids = await workspaceProjects();
      await (await guard(ids.a).reserve(search(0.1))).release();
      let unlock: () => void = () => undefined;
      const locked = new Promise<void>((done) => {
        unlock = done;
      });
      let held: () => void = () => undefined;
      let failed: (error: unknown) => void = () => undefined;
      const holding = new Promise<void>((done, fail) => {
        held = done;
        failed = fail;
      });
      const lock = holder
        .transaction(async (tx) => {
          await tx
            .select({ id: budgets.id })
            .from(budgets)
            .where(and(eq(budgets.projectId, ids.a), eq(budgets.month, MONTH)))
            .for('update');
          held();
          await locked;
        })
        .catch((error: unknown) => {
          failed(error);
          throw error;
        });
      let timer: NodeJS.Timeout | undefined;
      let contender: ReturnType<ReturnType<typeof guard>['reserve']> | null =
        null;
      try {
        await holding;
        contender = guard(ids.b).reserve(search(0.5));
        const admitted = await Promise.race([
          contender,
          new Promise<null>((done) => {
            timer = setTimeout(() => {
              done(null);
            }, LOCK_WAIT_MS);
          }),
        ]);
        expect(admitted).not.toBeNull();
      } finally {
        clearTimeout(timer);
        unlock();
        const [admittedB] = await Promise.allSettled([
          contender ?? Promise.resolve(null),
          lock,
        ]);
        if (admittedB.status === 'fulfilled' && admittedB.value !== null)
          await admittedB.value.release();
        await lock;
      }
    },
    LOCK_WAIT_MS * 3,
  );

  it('recovers and prunes only A’s rows, leaving B’s open reservation and spend', async () => {
    const ids = await workspaceProjects();
    await guard(ids.a).reserve(search(0.4));
    await db
      .update(budgetReservations)
      .set({
        createdAt: new Date('2026-01-01T00:00:00Z'),
        recoverAfter: new Date('2026-01-01T01:00:00Z'),
      })
      .where(eq(budgetReservations.projectId, ids.a));
    await guard(ids.b).reserve(search(0.3));
    const before = await state(ids.b);
    await recoverReservations(db, logger);
    expect(await state(ids.a)).toMatchObject({
      buckets: [{ spentUsd: 0.4 }],
      reservations: [{ state: 'settled', basis: 'recovered' }],
    });
    expect(await state(ids.b)).toEqual(before);

    await (await guard(ids.a, () => OLD).reserve(search(0.2))).release();
    await pruneReservations(db, NOW);
    expect((await state(ids.a)).reservations).toEqual([
      expect.objectContaining({ state: 'settled', basis: 'recovered' }),
    ]);
    expect(await state(ids.b)).toEqual(before);
  });
});
