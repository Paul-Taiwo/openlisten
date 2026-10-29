import { DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BudgetExceededError } from '../src/budget/budgetExceededError.ts';
import { createBudgetGuard } from '../src/budget/createBudgetGuard.ts';
import { createLogger } from '../src/logger/createLogger.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { projects } from '../src/db/schema.ts';
import { getSpend } from '../src/budget/getSpend.ts';
import type { Db, TestDatabase } from '../src/types.ts';

const now = new Date('2026-10-11T00:00:00Z');
let testDb: TestDatabase;
let db: Db;
const MAX_USD = 100;
const rule = (defaultUsd: number) => ({ defaultUsd, maxUsd: MAX_USD });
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

async function guardFor(capUsd: number, clock: () => Date = () => now) {
  const projectId = randomUUID();
  await db.insert(projects).values({
    workspaceId: DEFAULT_WORKSPACE_ID,
    id: projectId,
    name: 'p',
    description: 'd',
  });
  const warnings: Record<string, unknown>[] = [];
  const logger = createLogger({ name: 'test', level: 'silent' });
  const guard = createBudgetGuard({
    db,
    projectId,
    provider: 'x',
    cap: rule(capUsd),
    warningPercent: 80,
    now: clock,
    logger: Object.assign(logger, {
      warn: (fields: Record<string, unknown>) => {
        warnings.push(fields);
      },
    }),
  });
  return { projectId, guard, warnings };
}

describe('project caps', () => {
  it('fails loudly for a project that does not exist', async () => {
    await expect(getSpend(db, randomUUID(), 'x', now, rule(1))).rejects.toThrow(
      'is missing',
    );
  });

  async function setCap(projectId: string, xCapUsd: number | null) {
    await db
      .update(projects)
      .set({ xCapUsd })
      .where(eq(projects.id, projectId));
  }

  it('enforces a lower project cap over the env default', async () => {
    const { projectId, guard } = await guardFor(1);
    await setCap(projectId, 0.25);
    await expect(guard.reserve(req(0.3))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    await expect(guard.reserve(req(0.25))).resolves.toBeDefined();
  });

  it('lets a project cap go above the env default', async () => {
    const { projectId, guard } = await guardFor(1);
    await setCap(projectId, 3);
    await expect(guard.reserve(req(1.5))).resolves.toBeDefined();
    expect(await getSpend(db, projectId, 'x', now, rule(1))).toMatchObject({
      capUsd: 3,
    });
  });

  it('follows the env default when the project has no cap', async () => {
    const { projectId, guard } = await guardFor(1);
    await (await guard.reserve(req(0.1))).release();
    const lowered = createBudgetGuard({
      logger: createLogger({ name: 'test', level: 'silent' }),
      db,
      projectId,
      provider: 'x',
      cap: rule(0.2),
      warningPercent: 80,
      now: () => now,
    });
    await expect(lowered.reserve(req(0.3))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    expect(await getSpend(db, projectId, 'x', now, rule(0.5))).toMatchObject({
      capUsd: 0.5,
    });
  });

  it('keeps project caps per provider', async () => {
    const { projectId } = await guardFor(1);
    await db
      .update(projects)
      .set({ llmBudgetUsd: 7 })
      .where(eq(projects.id, projectId));
    expect(await getSpend(db, projectId, 'x', now, rule(1))).toMatchObject({
      capUsd: 1,
    });
    expect(await getSpend(db, projectId, 'llm', now, rule(1))).toMatchObject({
      capUsd: 7,
    });
  });

  it('caps a stored project cap at the admin maximum', async () => {
    const { projectId } = await guardFor(1);
    await db
      .update(projects)
      .set({ xCapUsd: 50 })
      .where(eq(projects.id, projectId));
    const limited = { defaultUsd: 1, maxUsd: 20 };
    expect(await getSpend(db, projectId, 'x', now, limited)).toMatchObject({
      capUsd: 20,
    });
    const guard = createBudgetGuard({
      logger: createLogger({ name: 'test', level: 'silent' }),
      db,
      projectId,
      provider: 'x',
      cap: limited,
      warningPercent: 80,
      now: () => now,
    });
    await expect(guard.reserve(req(21))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    const [stored] = await db
      .select({ xCapUsd: projects.xCapUsd })
      .from(projects)
      .where(eq(projects.id, projectId));
    expect(stored?.xCapUsd).toBe(50);
  });
});

describe('budget guard', () => {
  it('allows a reservation exactly at the cap and refuses one cent more', async () => {
    const { guard } = await guardFor(1);
    const full = await guard.reserve(req(1));
    await expect(guard.reserve(req(0.000001))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    await full.release();
    await expect(guard.reserve(req(0.5))).resolves.toBeDefined();
  });

  it('never lets parallel reservations overshoot the cap', async () => {
    const { guard } = await guardFor(1);
    const results = await Promise.allSettled(
      [0.4, 0.4, 0.4].map((usd) => guard.reserve(req(usd))),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
  });

  it('records actual spend per query and frees the unused reservation', async () => {
    const { projectId, guard } = await guardFor(1);
    const first = await guard.reserve(req(0.5, 'brand'));
    await first.settle(0.1, 'reported');
    const second = await guard.reserve(req(0.5, 'brand'));
    await second.settle(0.2, 'reported');
    const third = await guard.reserve(req(0.5, 'competitors'));
    await third.settle(0.05, 'reported');

    await expect(guard.reserve(req(0.65))).resolves.toBeDefined();
    const spend = await getSpend(db, projectId, 'x', now, rule(1));
    expect(spend.spentUsd).toBeCloseTo(0.35, 6);
    expect(spend.perQuery.brand).toBeCloseTo(0.3, 6);
    expect(spend.perQuery.competitors).toBeCloseTo(0.05, 6);
  });

  it('warns from 80% and reports exhaustion at 100%', async () => {
    const { guard } = await guardFor(10);
    const below = await (
      await guard.reserve(req(7.99))
    ).settle(7.99, 'reported');
    expect(below).toMatchObject({ warning: false, exhausted: false });
    const at = await (await guard.reserve(req(0.01))).settle(0.01, 'reported');
    expect(at).toMatchObject({ warning: true, exhausted: false });
    const full = await (await guard.reserve(req(2))).settle(2, 'reported');
    expect(full).toMatchObject({ warning: true, exhausted: true });
    await expect(guard.reserve(req(0.005))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });
});

describe('budget guard safety', () => {
  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses a reservation of %s',
    async (usd) => {
      const { guard } = await guardFor(1);
      await expect(guard.reserve(req(usd))).rejects.toBeInstanceOf(RangeError);
    },
  );

  it('refuses a negative settlement without touching recorded spend', async () => {
    const { projectId, guard } = await guardFor(1);
    await (await guard.reserve(req(0.2))).settle(0.2, 'reported');
    const reservation = await guard.reserve(req(0.1));
    await expect(reservation.settle(-1, 'reported')).rejects.toBeInstanceOf(
      RangeError,
    );
    expect(
      (await getSpend(db, projectId, 'x', now, rule(1))).spentUsd,
    ).toBeCloseTo(0.2, 6);
    await reservation.release();
  });
});

describe('budget guard precision and lifecycle', () => {
  it('rounds sub-micro amounts up so repeats cannot cross the cap', async () => {
    const { projectId, guard } = await guardFor(0.000003);
    for (let i = 0; i < 3; i += 1) {
      await (await guard.reserve(req(0.0000004))).settle(0.0000004, 'reported');
    }
    await expect(guard.reserve(req(0.0000004))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    expect(
      (await getSpend(db, projectId, 'x', now, rule(1))).spentUsd,
    ).toBeCloseTo(0.000003, 6);
  });

  it('counts any positive charge as at least one micro-dollar', async () => {
    const { guard } = await guardFor(0.000002);
    await (await guard.reserve(req(1e-10))).settle(1e-10, 'reported');
    await (await guard.reserve(req(1e-10))).settle(1e-10, 'reported');
    await expect(guard.reserve(req(1e-10))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });

  it('rounds a fractional cap down', async () => {
    const { guard } = await guardFor(0.0000009996);
    await expect(guard.reserve(req(0.000001))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });

  it('does not round float noise up by a micro-dollar', async () => {
    const { guard } = await guardFor(0.03);
    await (await guard.reserve(req(0.005 * 3))).settle(0.005 * 3, 'reported');
    await expect(guard.reserve(req(0.005 * 3))).resolves.toBeDefined();
  });

  it('records the full cost when a request costs more than was reserved', async () => {
    const { projectId, guard, warnings } = await guardFor(1);
    const status = await (
      await guard.reserve(req(0.5))
    ).settle(0.6, 'reported');
    expect(status).toMatchObject({ spentUsd: 0.6, overrunUsd: 0.1 });
    expect(await getSpend(db, projectId, 'x', now, rule(1))).toMatchObject({
      spentUsd: 0.6,
      perQuery: { q: 0.6 },
    });
    expect(warnings).toEqual([
      expect.objectContaining({
        projectId,
        provider: 'x',
        reservedUsd: 0.5,
        actualUsd: 0.6,
      }),
    ]);
    await expect(guard.reserve(req(0.5))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    await expect(guard.reserve(req(0.4))).resolves.toBeDefined();
  });

  it('records an overrun that crosses the cap and refuses later requests', async () => {
    const { projectId, guard } = await guardFor(1);
    const status = await (
      await guard.reserve(req(0.9))
    ).settle(1.2, 'reported');
    expect(status).toMatchObject({ spentUsd: 1.2, exhausted: true });
    expect((await getSpend(db, projectId, 'x', now, rule(1))).spentUsd).toBe(
      1.2,
    );
    await expect(guard.reserve(req(0.000001))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });

  it('validates a reservation before writing the budget row', async () => {
    const { projectId, guard } = await guardFor(1);
    await expect(guard.reserve(req(-1))).rejects.toBeInstanceOf(RangeError);
    expect((await getSpend(db, projectId, 'x', now, rule(1))).recorded).toBe(
      false,
    );
  });

  it('settles into the month it reserved in', async () => {
    let clock = new Date('2026-10-31T23:59:59Z');
    const { projectId, guard } = await guardFor(1, () => clock);
    const reservation = await guard.reserve(req(0.5));
    clock = new Date('2026-11-01T00:00:01Z');
    await reservation.settle(0.2, 'reported');
    expect(
      (
        await getSpend(
          db,
          projectId,
          'x',
          new Date('2026-10-31T12:00:00Z'),
          rule(1),
        )
      ).spentUsd,
    ).toBeCloseTo(0.2, 6);
    expect((await getSpend(db, projectId, 'x', clock, rule(1))).recorded).toBe(
      false,
    );
  });

  it('closes a reservation only once', async () => {
    const { guard } = await guardFor(1);
    const reservation = await guard.reserve(req(0.1));
    await reservation.settle(0.1, 'reported');
    await expect(reservation.settle(0.1, 'reported')).rejects.toThrow(
      'already closed',
    );
    await expect(reservation.release()).rejects.toThrow('already closed');
  });
});

describe('getSpend', () => {
  it('projects month-end spend from the elapsed share of the month', async () => {
    const { projectId, guard } = await guardFor(100);
    await (await guard.reserve(req(3))).settle(3, 'reported');
    const spend = await getSpend(db, projectId, 'x', now, rule(1));
    expect(spend.projectedUsd).toBeCloseTo(9.3, 6);
  });

  it('reports the cap and nothing recorded before the first spend this month', async () => {
    const { projectId } = await guardFor(1);
    expect(await getSpend(db, projectId, 'x', now, rule(1))).toEqual({
      capUsd: 1,
      spentUsd: 0,
      perQuery: {},
      projectedUsd: 0,
      recorded: false,
      estimatedUsd: 0,
      reservedUsd: 0,
    });
  });
});
