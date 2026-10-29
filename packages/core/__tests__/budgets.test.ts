import { DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { BudgetExceededError } from '../src/budget/budgetExceededError.ts';
import { budgetMonth } from '../src/budget/budgetMonth.ts';
import { createBudgetGuard } from '../src/budget/createBudgetGuard.ts';
import { createLogger } from '../src/logger/createLogger.ts';
import { createRedis } from '../src/queues/createRedis.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { budgets, projects } from '../src/db/schema.ts';
import { getSpend } from '../src/budget/getSpend.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { rebuildBudgetCounters } from '../src/budget/rebuildBudgetCounters.ts';
import type { Db, TestDatabase } from '../src/types.ts';

const now = new Date('2026-10-11T00:00:00Z');
let testDb: TestDatabase;
let db: Db;
const redis = createRedis(loadConfig().REDIS_URL);
const usedKeys: string[] = [];
const MAX_USD = 100;
const rule = (defaultUsd: number) => ({ defaultUsd, maxUsd: MAX_USD });

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

afterAll(async () => {
  if (usedKeys.length > 0) await redis.del(...usedKeys);
  await redis.quit();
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
  usedKeys.push(
    `budget:${projectId}:x:${budgetMonth(now)}`,
    `budget:${projectId}:x:2026-11`,
  );
  const warnings: Record<string, unknown>[] = [];
  const logger = createLogger({ name: 'test', level: 'silent' });
  const guard = createBudgetGuard({
    db,
    redis,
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
    await expect(guard.reserve(0.3)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    await expect(guard.reserve(0.25)).resolves.toBeDefined();
  });

  it('lets a project cap go above the env default', async () => {
    const { projectId, guard } = await guardFor(1);
    await setCap(projectId, 3);
    await expect(guard.reserve(1.5)).resolves.toBeDefined();
    expect(await getSpend(db, projectId, 'x', now, rule(1))).toMatchObject({
      capUsd: 3,
    });
  });

  it('follows the env default when the project has no cap', async () => {
    const { projectId, guard } = await guardFor(1);
    await (await guard.reserve(0.1)).release();
    const lowered = createBudgetGuard({
      logger: createLogger({ name: 'test', level: 'silent' }),
      db,
      redis,
      projectId,
      provider: 'x',
      cap: rule(0.2),
      warningPercent: 80,
      now: () => now,
    });
    await expect(lowered.reserve(0.3)).rejects.toBeInstanceOf(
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
      redis,
      projectId,
      provider: 'x',
      cap: limited,
      warningPercent: 80,
      now: () => now,
    });
    await expect(guard.reserve(21)).rejects.toBeInstanceOf(BudgetExceededError);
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
    const full = await guard.reserve(1);
    await expect(guard.reserve(0.000001)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    await full.release();
    await expect(guard.reserve(0.5)).resolves.toBeDefined();
  });

  it('never lets parallel reservations overshoot the cap', async () => {
    const { guard } = await guardFor(1);
    const results = await Promise.allSettled(
      [0.4, 0.4, 0.4].map((usd) => guard.reserve(usd)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
  });

  it('records actual spend per query and frees the unused reservation', async () => {
    const { projectId, guard } = await guardFor(1);
    const first = await guard.reserve(0.5);
    await first.settle(0.1, 'brand');
    const second = await guard.reserve(0.5);
    await second.settle(0.2, 'brand');
    const third = await guard.reserve(0.5);
    await third.settle(0.05, 'competitors');

    await expect(guard.reserve(0.65)).resolves.toBeDefined();
    const spend = await getSpend(db, projectId, 'x', now, rule(1));
    expect(spend.spentUsd).toBeCloseTo(0.35, 6);
    expect(spend.perQuery.brand).toBeCloseTo(0.3, 6);
    expect(spend.perQuery.competitors).toBeCloseTo(0.05, 6);
  });

  it('warns from 80% and reports exhaustion at 100%', async () => {
    const { guard } = await guardFor(10);
    const below = await (await guard.reserve(7.99)).settle(7.99, 'q');
    expect(below).toMatchObject({ warning: false, exhausted: false });
    const at = await (await guard.reserve(0.01)).settle(0.01, 'q');
    expect(at).toMatchObject({ warning: true, exhausted: false });
    const full = await (await guard.reserve(2)).settle(2, 'q');
    expect(full).toMatchObject({ warning: true, exhausted: true });
    await expect(guard.reserve(0.005)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });

  it('rebuilds a lost counter from Postgres before reserving', async () => {
    const { guard } = await guardFor(1);
    await (await guard.reserve(0.9)).settle(0.9, 'q');
    await redis.del(usedKeys.at(-2) ?? '');
    await expect(guard.reserve(0.2)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });

  it('resets counters to Postgres values on boot', async () => {
    const { guard } = await guardFor(1);
    await (await guard.reserve(0.6)).settle(0.6, 'q');
    await redis.set(usedKeys.at(-2) ?? '', 0);
    await rebuildBudgetCounters(db, redis, now);
    await expect(guard.reserve(0.5)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });
});

describe('budget guard safety', () => {
  it('rebuild raises a low counter but keeps in-flight reservations', async () => {
    const { guard } = await guardFor(1);
    await (await guard.reserve(0.3)).settle(0.3, 'q');
    const inFlight = await guard.reserve(0.5);
    await rebuildBudgetCounters(db, redis, now);
    await expect(guard.reserve(0.3)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    await inFlight.release();
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses a reservation of %s',
    async (usd) => {
      const { guard } = await guardFor(1);
      await expect(guard.reserve(usd)).rejects.toBeInstanceOf(RangeError);
    },
  );

  it('refuses a negative settlement without touching recorded spend', async () => {
    const { projectId, guard } = await guardFor(1);
    await (await guard.reserve(0.2)).settle(0.2, 'q');
    const reservation = await guard.reserve(0.1);
    await expect(reservation.settle(-1, 'q')).rejects.toBeInstanceOf(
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
      await (await guard.reserve(0.0000004)).settle(0.0000004, 'q');
    }
    await expect(guard.reserve(0.0000004)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    expect(
      (await getSpend(db, projectId, 'x', now, rule(1))).spentUsd,
    ).toBeCloseTo(0.000003, 6);
  });

  it('counts any positive charge as at least one micro-dollar', async () => {
    const { guard } = await guardFor(0.000002);
    await (await guard.reserve(1e-10)).settle(1e-10, 'q');
    await (await guard.reserve(1e-10)).settle(1e-10, 'q');
    await expect(guard.reserve(1e-10)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });

  it('rounds a fractional cap down', async () => {
    const { guard } = await guardFor(0.0000009996);
    await expect(guard.reserve(0.000001)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });

  it('does not round float noise up by a micro-dollar', async () => {
    const { guard } = await guardFor(0.03);
    await (await guard.reserve(0.005 * 3)).settle(0.005 * 3, 'q');
    await expect(guard.reserve(0.005 * 3)).resolves.toBeDefined();
  });

  it('records the full cost when a request costs more than was reserved', async () => {
    const { projectId, guard, warnings } = await guardFor(1);
    const status = await (await guard.reserve(0.5)).settle(0.6, 'q');
    expect(status).toMatchObject({ spentUsd: 0.6, overrunUsd: 0.1 });
    expect(await getSpend(db, projectId, 'x', now, rule(1))).toMatchObject({
      spentUsd: 0.6,
      perQuery: { q: 0.6 },
    });
    expect(await redis.get(`budget:${projectId}:x:${budgetMonth(now)}`)).toBe(
      '600000',
    );
    expect(warnings).toEqual([
      expect.objectContaining({
        projectId,
        provider: 'x',
        reservedUsd: 0.5,
        actualUsd: 0.6,
      }),
    ]);
    await expect(guard.reserve(0.5)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    await expect(guard.reserve(0.4)).resolves.toBeDefined();
  });

  it('records an overrun that crosses the cap and refuses later requests', async () => {
    const { projectId, guard } = await guardFor(1);
    const status = await (await guard.reserve(0.9)).settle(1.2, 'q');
    expect(status).toMatchObject({ spentUsd: 1.2, exhausted: true });
    expect((await getSpend(db, projectId, 'x', now, rule(1))).spentUsd).toBe(
      1.2,
    );
    await expect(guard.reserve(0.000001)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });

  it('validates a reservation before writing the budget row', async () => {
    const { projectId, guard } = await guardFor(1);
    await expect(guard.reserve(-1)).rejects.toBeInstanceOf(RangeError);
    expect((await getSpend(db, projectId, 'x', now, rule(1))).recorded).toBe(
      false,
    );
  });

  it('settles into the month it reserved in', async () => {
    let clock = new Date('2026-10-31T23:59:59Z');
    const { projectId, guard } = await guardFor(1, () => clock);
    const reservation = await guard.reserve(0.5);
    clock = new Date('2026-11-01T00:00:01Z');
    await reservation.settle(0.2, 'q');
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

  it('keeps the hold when settlement cannot be recorded', async () => {
    const { projectId, guard } = await guardFor(1);
    const reservation = await guard.reserve(0.7);
    await db.delete(budgets).where(eq(budgets.projectId, projectId));
    await expect(reservation.settle(0.1, 'q')).rejects.toThrow(
      'Budget row disappeared',
    );
    await expect(guard.reserve(0.4)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });

  it('closes a reservation only once', async () => {
    const { guard } = await guardFor(1);
    const reservation = await guard.reserve(0.1);
    await reservation.settle(0.1, 'q');
    await expect(reservation.settle(0.1, 'q')).rejects.toThrow(
      'already closed',
    );
    await expect(reservation.release()).rejects.toThrow('already closed');
  });
});

describe('getSpend', () => {
  it('projects month-end spend from the elapsed share of the month', async () => {
    const { projectId, guard } = await guardFor(100);
    await (await guard.reserve(3)).settle(3, 'q');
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
    });
  });
});

describe('closing a reservation after a failed paid request', () => {
  async function failingGuard(incrby: typeof redis.incrby) {
    const projectId = randomUUID();
    await db.insert(projects).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      id: projectId,
      name: 'p',
      description: 'd',
    });
    usedKeys.push(`budget:${projectId}:x:${budgetMonth(now)}`);
    const lines: string[] = [];
    const guard = createBudgetGuard({
      db,
      redis: Object.assign(Object.create(redis) as typeof redis, { incrby }),
      projectId,
      provider: 'x',
      cap: rule(10),
      warningPercent: 80,
      now: () => now,
      logger: createLogger({
        name: 'test',
        destination: { write: (line: string) => lines.push(line) },
      }),
    });
    return { projectId, guard, lines };
  }

  const provider = Object.assign(new TypeError('provider body sentinel'), {
    code: 'ECONNRESET',
  });

  it('logs both errors once, keeps the accounting error and closes only once', async () => {
    const accounting = Object.assign(new Error('redis sentinel'), {
      code: 'ECONNREFUSED',
    });
    const incrby = vi.fn(() => Promise.reject(accounting));
    const { projectId, guard, lines } = await failingGuard(incrby);
    const reservation = await guard.reserve(0.5);
    await expect(
      reservation.closeAfterFailure(provider, 0, 'x:search', 'x-recent-search'),
    ).rejects.toBe(accounting);
    expect(lines).toHaveLength(1);
    const [logged] = lines;
    await expect(
      reservation.closeAfterFailure(provider, 0, 'x:search', 'x-recent-search'),
    ).rejects.toThrow('already closed');
    expect(incrby).toHaveBeenCalledTimes(1);
    expect(JSON.parse(logged ?? '{}')).toMatchObject({
      projectId,
      provider: 'x',
      operation: 'x-recent-search',
      failure: { name: 'TypeError', code: 'ECONNRESET' },
      accounting: { name: 'Error', code: 'ECONNREFUSED' },
    });
    expect(logged).not.toContain('sentinel');
  });

  it('keeps the settled spend and the reserved counter when the settle half fails', async () => {
    const accounting = Object.assign(new Error('redis sentinel'), {
      code: 'ECONNREFUSED',
    });
    const incrby = vi.fn(() => Promise.reject(accounting));
    const { projectId, guard, lines } = await failingGuard(incrby);
    const reservation = await guard.reserve(0.5);
    const counter = `budget:${projectId}:x:${budgetMonth(now)}`;
    const reserved = await redis.get(counter);
    await expect(
      reservation.closeAfterFailure(
        provider,
        0.5,
        'x:search',
        'x-recent-search',
      ),
    ).rejects.toBe(accounting);
    await expect(
      reservation.closeAfterFailure(
        provider,
        0.5,
        'x:search',
        'x-recent-search',
      ),
    ).rejects.toThrow('already closed');
    expect(incrby).toHaveBeenCalledTimes(1);
    const [row] = await db
      .select({ spentUsd: budgets.spentUsd })
      .from(budgets)
      .where(eq(budgets.projectId, projectId));
    expect(row?.spentUsd).toBeCloseTo(0.5);
    expect(await redis.get(counter)).toBe(reserved);
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
      failure: { name: 'TypeError', code: 'ECONNRESET' },
      accounting: { name: 'Error', code: 'ECONNREFUSED' },
    });
  });

  it('closes quietly when cleanup succeeds', async () => {
    const { guard, lines } = await failingGuard(redis.incrby.bind(redis));
    const reservation = await guard.reserve(0.5);
    await expect(
      reservation.closeAfterFailure(
        provider,
        0.5,
        'x:search',
        'x-recent-search',
      ),
    ).resolves.toBeUndefined();
    expect(lines).toEqual([]);
  });
});
