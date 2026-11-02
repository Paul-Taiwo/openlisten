import { randomUUID } from 'node:crypto';

import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BudgetExceededError } from '../src/budget/budgetExceededError.ts';
import { createBudgetGuard } from '../src/budget/createBudgetGuard.ts';
import { getSpend } from '../src/budget/getSpend.ts';
import { pruneReservations } from '../src/budget/pruneReservations.ts';
import { recoverReservations } from '../src/budget/recoverReservations.ts';
import { DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import * as schema from '../src/db/schema.ts';
import { budgetReservations, budgets, projects } from '../src/db/schema.ts';
import { createLogger } from '../src/logger/createLogger.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type { Db, TestDatabase } from '../src/types.ts';

let testDb: TestDatabase;
let db: Db;
const now = new Date('2026-10-11T00:00:00Z');
const logger = createLogger({ name: 'test', level: 'silent' });
const req = (worstCaseUsd: number, queryKey = 'q') => ({
  worstCaseUsd,
  queryKey,
  operation: 'x-recent-search' as const,
});

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

async function project() {
  const id = randomUUID();
  await db.insert(projects).values({
    workspaceId: DEFAULT_WORKSPACE_ID,
    id,
    name: 'p',
    description: 'd',
  });
  return id;
}

function guardOn(
  projectId: string,
  connection: Db = db,
  capUsd = 1,
  clock: () => Date = () => now,
) {
  return createBudgetGuard({
    db: connection,
    projectId,
    provider: 'x',
    cap: { defaultUsd: capUsd, maxUsd: Math.max(capUsd, 100) },
    warningPercent: 80,
    now: clock,
    logger,
  });
}

function losingAcknowledgement(afterCommit: boolean): Db {
  let lost = false;
  return Object.assign(Object.create(db) as Db, {
    transaction: async (...args: Parameters<Db['transaction']>) => {
      if (lost) return db.transaction(...args);
      lost = true;
      if (!afterCommit) throw new Error('invented connection loss');
      await db.transaction(...args);
      throw new Error('invented lost acknowledgement');
    },
  });
}

async function rows(projectId: string) {
  return db
    .select()
    .from(budgetReservations)
    .where(eq(budgetReservations.projectId, projectId));
}

async function spent(projectId: string, month = '2026-10') {
  const [row] = await db
    .select({ spentUsd: budgets.spentUsd, perQuery: budgets.perQuery })
    .from(budgets)
    .where(and(eq(budgets.projectId, projectId), eq(budgets.month, month)));
  return row;
}

async function makeStale(projectId: string) {
  await db
    .update(budgetReservations)
    .set({
      createdAt: new Date('2026-01-01T00:00:00Z'),
      recoverAfter: new Date('2026-01-01T01:00:00Z'),
    })
    .where(eq(budgetReservations.projectId, projectId));
}

function gate() {
  let open = (): void => {
    throw new Error('gate not ready');
  };
  const opened = new Promise<void>((resolve) => {
    open = () => {
      resolve();
    };
  });
  return {
    opened,
    open: () => {
      open();
    },
  };
}

async function untilWaiting() {
  for (let poll = 0; poll < 150; poll += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`,
    );
    if (row !== undefined && row.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('nothing waited on the held lock');
}

function holdingTransaction(call: number) {
  const reached = gate();
  const release = gate();
  let calls = 0;
  const wrapped: Db = Object.assign(Object.create(db) as Db, {
    transaction: (...[work, config]: Parameters<Db['transaction']>) => {
      calls += 1;
      if (calls !== call) return db.transaction(work, config);
      return db.transaction(async (tx) => {
        const result = await work(tx);
        reached.open();
        await release.opened;
        return result;
      }, config);
    },
  });
  return { db: wrapped, reached: reached.opened, release: release.open };
}

function failingTransaction(
  call: number,
  failure: Error,
  commitFirst: boolean,
) {
  let calls = 0;
  const wrapped: Db = Object.assign(Object.create(db) as Db, {
    transaction: async (...args: Parameters<Db['transaction']>) => {
      calls += 1;
      if (calls !== call) return db.transaction(...args);
      if (commitFirst) await db.transaction(...args);
      throw failure;
    },
  });
  return wrapped;
}

describe('admission', () => {
  it('admits exactly what fits when two reservations race', async () => {
    const projectId = await project();
    const results = await Promise.allSettled([
      guardOn(projectId).reserve(req(0.6)),
      guardOn(projectId).reserve(req(0.6)),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((r) => r.status === 'rejected');
    expect(refused?.status === 'rejected' && refused.reason).toBeInstanceOf(
      BudgetExceededError,
    );
    expect(await rows(projectId)).toHaveLength(1);
  });

  it('keeps a permit whose commit acknowledgement was lost, and gives none when nothing committed', async () => {
    const projectId = await project();
    await expect(
      guardOn(projectId, losingAcknowledgement(true)).reserve(req(0.4)),
    ).resolves.toBeDefined();
    await expect(
      guardOn(projectId, losingAcknowledgement(false)).reserve(req(0.4)),
    ).rejects.toThrow('invented connection loss');
    expect(await rows(projectId)).toEqual([
      expect.objectContaining({ state: 'open', worstMicros: 400000 }),
    ]);
  });

  it('reads the cap and exposure on the locked connection', async () => {
    const projectId = await project();
    const client = postgres(testDb.url, { max: 1 });
    const single: Db = drizzle({ client, schema, casing: 'snake_case' });
    try {
      const reservation = await guardOn(projectId, single).reserve(req(0.3));
      await reservation.settle(0.2, 'reported');
    } finally {
      await client.end();
    }
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.2, 6);
  });

  it('refuses an amount outside the supported range before writing', async () => {
    const projectId = await project();
    await expect(
      guardOn(projectId).reserve(req(1_000_000)),
    ).rejects.toBeInstanceOf(RangeError);
    expect(await spent(projectId)).toBeUndefined();
  });
});

describe('closing', () => {
  it('counts a settle whose acknowledgement was lost exactly once', async () => {
    const projectId = await project();
    const reservation = await guardOn(
      projectId,
      Object.assign(Object.create(db) as Db, {
        transaction: (() => {
          let calls = 0;
          return async (...args: Parameters<Db['transaction']>) => {
            calls += 1;
            const result = await db.transaction(...args);
            if (calls === 2) throw new Error('invented lost acknowledgement');
            return result;
          };
        })(),
      }),
    ).reserve(req(0.5));
    await expect(reservation.settle(0.3, 'reported')).rejects.toThrow(
      'lost acknowledgement',
    );
    await expect(reservation.settle(0.3, 'reported')).rejects.toThrow(
      'already closed',
    );
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.3, 6);
  });

  it('records the cost basis of each close', async () => {
    const projectId = await project();
    const guard = guardOn(projectId);
    await (await guard.reserve(req(0.1))).settle(0.1, 'reported');
    await (
      await guard.reserve(req(0.2))
    ).closeAfterFailure(new Error('x'), 0.2);
    expect(
      (await rows(projectId)).map((row) => [row.basis, row.actualMicros]),
    ).toEqual(
      expect.arrayContaining([
        ['reported', 100000],
        ['conservative', 200000],
      ]),
    );
  });

  it('records a known actual past the old ledger limit in full, once', async () => {
    const projectId = await project();
    const guard = guardOn(projectId, db, 999_999);
    const reservation = await guard.reserve(req(0.1));
    await db
      .update(budgets)
      .set({ spentUsd: 999_998.5 })
      .where(eq(budgets.projectId, projectId));
    await reservation.settle(2, 'reported');
    await expect(reservation.settle(2, 'reported')).rejects.toThrow(
      'already closed',
    );
    const [raw] = await db.execute<{ exact: boolean }>(
      sql`select spent_usd = 1000000.5 and (per_query ->> 'q')::numeric = 2 as exact from budgets where project_id = ${projectId}`,
    );
    expect(raw?.exact).toBe(true);
    expect(await recoverReservations(db, logger)).toMatchObject({
      recovered: 0,
    });
    await expect(guard.reserve(req(0.1))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });

  it('refuses a settled reported row without an actual at the database', async () => {
    const projectId = await project();
    await guardOn(projectId).reserve(req(0.1));
    for (const basis of ['reported', 'conservative'] as const)
      await expect(
        db
          .update(budgetReservations)
          .set({
            state: 'settled',
            basis,
            countedMicros: 100000,
            closedAt: new Date(),
          })
          .where(eq(budgetReservations.projectId, projectId)),
      ).rejects.toThrow();
  });
});

describe('recovery', () => {
  it('posts a stale hold at worst case and then accepts one larger late actual', async () => {
    const projectId = await project();
    const reservation = await guardOn(projectId).reserve(req(0.5));
    await makeStale(projectId);
    expect(await recoverReservations(db, logger)).toMatchObject({
      recovered: 1,
    });
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.5, 6);
    await reservation.settle(0.7, 'reported');
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.7, 6);
    await expect(reservation.settle(0.9, 'reported')).rejects.toThrow(
      'already closed',
    );
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.7, 6);
  });

  it('keeps the estimate when the first late actual is lower, and refuses a second one', async () => {
    const projectId = await project();
    const reservation = await guardOn(projectId).reserve(req(0.5));
    await makeStale(projectId);
    await recoverReservations(db, logger);
    await reservation.settle(0.2, 'reported');
    await expect(reservation.settle(0.9, 'reported')).rejects.toThrow(
      'already closed',
    );
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.5, 6);
    expect(await rows(projectId)).toEqual([
      expect.objectContaining({
        basis: 'recovered',
        countedMicros: 500000,
        actualMicros: 200000,
      }),
    ]);
  });

  it('settles a stale hold once when two passes race, and never after a release', async () => {
    const first = await project();
    await guardOn(first).reserve(req(0.5));
    await makeStale(first);
    const passes = await Promise.all([
      recoverReservations(db, logger),
      recoverReservations(db, logger),
    ]);
    expect(passes.reduce((total, pass) => total + pass.recovered, 0)).toBe(1);
    expect((await spent(first))?.spentUsd).toBeCloseTo(0.5, 6);

    const second = await project();
    const released = await guardOn(second).reserve(req(0.5));
    await makeStale(second);
    await released.release();
    await recoverReservations(db, logger);
    expect((await spent(second))?.spentUsd).toBe(0);
  });

  it('refuses a release after recovery', async () => {
    const projectId = await project();
    const reservation = await guardOn(projectId).reserve(req(0.5));
    await makeStale(projectId);
    await recoverReservations(db, logger);
    await expect(reservation.release()).rejects.toThrow('already closed');
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.5, 6);
  });

  it('skips a budget row another transaction holds, without waiting', async () => {
    const projectId = await project();
    await guardOn(projectId).reserve(req(0.5));
    await makeStale(projectId);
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
      await tx
        .select()
        .from(budgets)
        .where(eq(budgets.projectId, projectId))
        .for('update');
      locked();
      await released;
    });
    let pass: Awaited<ReturnType<typeof recoverReservations>> | null = null;
    try {
      await ready;
      pass = await recoverReservations(db, logger);
    } finally {
      release();
      await holder;
    }
    expect(pass).toMatchObject({ recovered: 0, skipped: 1 });
    expect(await recoverReservations(db, logger)).toMatchObject({
      recovered: 1,
    });
  });

  it('posts to the month it was admitted in', async () => {
    const projectId = await project();
    let clock = new Date('2026-10-31T23:59:00Z');
    const guard = guardOn(projectId, db, 1, () => clock);
    await guard.reserve(req(0.4));
    clock = new Date('2026-11-02T00:00:00Z');
    await makeStale(projectId);
    await recoverReservations(db, logger);
    expect((await spent(projectId, '2026-10'))?.spentUsd).toBeCloseTo(0.4, 6);
    expect(await spent(projectId, '2026-11')).toBeUndefined();
  });
});

describe('retention and reporting', () => {
  it('prunes only old definitive rows, keeping open and recovered ones', async () => {
    const projectId = await project();
    const guard = guardOn(projectId);
    await (await guard.reserve(req(0.1))).settle(0.1, 'reported');
    await (await guard.reserve(req(0.1))).release();
    const late = await guard.reserve(req(0.1));
    await guard.reserve(req(0.1));
    await db
      .update(budgetReservations)
      .set({
        createdAt: new Date('2026-01-01T00:00:00Z'),
        recoverAfter: new Date('2026-01-01T01:00:00Z'),
      })
      .where(
        and(
          eq(budgetReservations.projectId, projectId),
          eq(budgetReservations.state, 'open'),
        ),
      );
    await recoverReservations(db, logger);
    await guard.reserve(req(0.1));
    await pruneReservations(db, new Date('2027-03-01T00:00:00Z'));
    expect(
      (await rows(projectId)).map((row) => `${row.state}:${String(row.basis)}`),
    ).toEqual(
      expect.arrayContaining([
        'settled:recovered',
        'settled:recovered',
        'open:null',
      ]),
    );
    expect(await rows(projectId)).toHaveLength(3);
    await late.settle(0.3, 'reported');
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.1 + 0.3 + 0.1, 6);
  });

  it('reports estimated and reserved amounts', async () => {
    const projectId = await project();
    const guard = guardOn(projectId);
    await (
      await guard.reserve(req(0.2))
    ).closeAfterFailure(new Error('x'), 0.2);
    await guard.reserve(req(0.3));
    expect(
      await getSpend(db, projectId, 'x', now, { defaultUsd: 1, maxUsd: 100 }),
    ).toMatchObject({ estimatedUsd: 0.2, reservedUsd: 0.3 });
  });
});

describe('races and failures', () => {
  it('uses a cap lowered while admission waited on the budget row', async () => {
    const projectId = await project();
    await (await guardOn(projectId).reserve(req(0.1))).release();
    const held = gate();
    const locked = gate();
    const holder = db.transaction(async (tx) => {
      await tx
        .select()
        .from(budgets)
        .where(eq(budgets.projectId, projectId))
        .for('update');
      locked.open();
      await held.opened;
    });
    let admission: Promise<unknown> = Promise.resolve();
    let results: PromiseSettledResult<unknown>[] = [];
    try {
      await locked.opened;
      admission = guardOn(projectId).reserve(req(0.5));
      await untilWaiting();
      await db
        .update(projects)
        .set({ xCapUsd: 0.1 })
        .where(eq(projects.id, projectId));
    } finally {
      held.open();
      results = await Promise.allSettled([holder, admission]);
    }
    expect(
      results[1]?.status === 'rejected' && results[1].reason,
    ).toBeInstanceOf(BudgetExceededError);
    expect(
      (await rows(projectId)).filter((row) => row.state === 'open'),
    ).toEqual([]);
  });

  it('keeps a hold whose settle failed counted until recovery posts it once', async () => {
    const projectId = await project();
    const reservation = await guardOn(
      projectId,
      failingTransaction(2, new Error('invented database failure'), false),
    ).reserve(req(0.7));
    await expect(reservation.settle(0.2, 'reported')).rejects.toThrow(
      'invented database failure',
    );
    await expect(guardOn(projectId).reserve(req(0.4))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    await makeStale(projectId);
    expect(await recoverReservations(db, logger)).toMatchObject({
      recovered: 1,
    });
    expect(await recoverReservations(db, logger)).toMatchObject({
      recovered: 0,
    });
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.7, 6);
  });

  it('lets a late settle win while recovery skips the held row', async () => {
    const projectId = await project();
    const holding = holdingTransaction(2);
    const reservation = await guardOn(projectId, holding.db).reserve(req(0.5));
    await makeStale(projectId);
    let late: Promise<unknown> = Promise.resolve();
    let pass: Awaited<ReturnType<typeof recoverReservations>> | null = null;
    let results: PromiseSettledResult<unknown>[] = [];
    try {
      late = reservation.settle(0.3, 'reported');
      await holding.reached;
      pass = await recoverReservations(db, logger);
    } finally {
      holding.release();
      results = await Promise.allSettled([late]);
    }
    expect(results[0]?.status).toBe('fulfilled');
    expect(pass).toMatchObject({ recovered: 0, skipped: 1 });
    expect(await recoverReservations(db, logger)).toMatchObject({
      recovered: 0,
    });
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.3, 6);
  });

  it('reconciles a late settle that waited for recovery to commit', async () => {
    const projectId = await project();
    const reservation = await guardOn(projectId).reserve(req(0.5));
    await makeStale(projectId);
    const holding = holdingTransaction(1);
    let recovery: Promise<unknown> = Promise.resolve();
    let late: Promise<unknown> = Promise.resolve();
    let results: PromiseSettledResult<unknown>[] = [];
    try {
      recovery = recoverReservations(holding.db, logger);
      await holding.reached;
      late = reservation.settle(0.8, 'reported');
      await untilWaiting();
    } finally {
      holding.release();
      results = await Promise.allSettled([recovery, late]);
    }
    expect(results.map((result) => result.status)).toEqual([
      'fulfilled',
      'fulfilled',
    ]);
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.8, 6);
  });

  it('refuses a retry after a lost acknowledgement on the first late actual', async () => {
    const projectId = await project();
    const reservation = await guardOn(
      projectId,
      failingTransaction(2, new Error('invented lost acknowledgement'), true),
    ).reserve(req(0.5));
    await makeStale(projectId);
    await recoverReservations(db, logger);
    await expect(reservation.settle(0.2, 'reported')).rejects.toThrow(
      'lost acknowledgement',
    );
    await expect(reservation.settle(0.2, 'reported')).rejects.toThrow(
      'already closed',
    );
    expect((await spent(projectId))?.spentUsd).toBeCloseTo(0.5, 6);
    expect(await rows(projectId)).toEqual([
      expect.objectContaining({ basis: 'recovered', actualMicros: 200000 }),
    ]);
  });

  it('gives no permit when the committed row no longer matches its request', async () => {
    const projectId = await project();
    let calls = 0;
    const tampering: Db = Object.assign(Object.create(db) as Db, {
      transaction: async (...args: Parameters<Db['transaction']>) => {
        calls += 1;
        if (calls !== 1) return db.transaction(...args);
        await db.transaction(...args);
        await db
          .update(budgetReservations)
          .set({ state: 'released', closedAt: new Date() })
          .where(eq(budgetReservations.projectId, projectId));
        throw new Error('invented lost acknowledgement');
      },
    });
    await expect(
      guardOn(projectId, tampering).reserve(req(0.4)),
    ).rejects.toThrow('invented lost acknowledgement');
  });

  it('logs both safe identities when a release after a failed request fails', async () => {
    const projectId = await project();
    const lines: string[] = [];
    const accounting = Object.assign(new Error('invented secretdb'), {
      code: 'ECONNREFUSED',
    });
    const reservation = await createBudgetGuard({
      db: failingTransaction(2, accounting, false),
      projectId,
      provider: 'x',
      cap: { defaultUsd: 1, maxUsd: 100 },
      warningPercent: 80,
      now: () => now,
      logger: createLogger({
        name: 'test',
        destination: { write: (line: string) => lines.push(line) },
      }),
    }).reserve(req(0.2, 'secret search text'));
    const provider = Object.assign(new TypeError('invented secretprov'), {
      code: 'ECONNRESET',
    });
    await expect(reservation.closeAfterFailure(provider, 0)).rejects.toBe(
      accounting,
    );
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
      projectId,
      operation: 'x-recent-search',
      failure: { name: 'TypeError', code: 'ECONNRESET' },
      accounting: { name: 'Error', code: 'ECONNREFUSED' },
    });
    for (const secret of ['secretdb', 'secretprov', 'secret search text'])
      expect(lines[0]).not.toContain(secret);
  });
});
