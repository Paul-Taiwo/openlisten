import { parseArgs } from 'node:util';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { checkPackHandles } from '../packs/checkPackHandles.ts';
import { createBudgetGuard } from '../budget/createBudgetGuard.ts';
import { createLogger } from '../logger/createLogger.ts';
import { createRedis } from '../queues/createRedis.ts';
import { createDb } from '../db/createDb.ts';
import { projects } from '../db/schema.ts';
import { loadConfig } from '../config/loadConfig.ts';
import { loadPacks } from '../packs/loadPacks.ts';
import { packCodes } from '../packs/packCodes.ts';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { project: { type: 'string' } },
    allowPositionals: false,
  });
  const projectId = z
    .uuid({ error: '--project must be an existing project UUID' })
    .parse(values.project);
  const config = loadConfig();
  if (!config.X_BEARER_TOKEN)
    throw new Error('X_BEARER_TOKEN is required for the paid handle check');
  const packs = await loadPacks(await packCodes());
  const db = createDb(config.DATABASE_URL);
  try {
    const [project] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.draft, false)));
    if (!project)
      throw new Error(
        '--project must identify an existing project; handle costs are charged to its X budget',
      );
    const redis = createRedis(config.REDIS_URL);
    try {
      const budget = createBudgetGuard({
        logger: createLogger({ name: 'packs:check-handles' }),
        db,
        redis,
        projectId,
        provider: 'x',
        capUsd: config.X_MONTHLY_CAP_USD,
        warningPercent: config.BUDGET_WARNING_PERCENT,
        now: () => new Date(),
      });
      const result = await checkPackHandles(packs, {
        budget,
        bearerToken: config.X_BEARER_TOKEN,
        pricePerUserRead: config.X_PRICE_PER_USER_READ,
        timeoutMs: config.X_REQUEST_TIMEOUT_MS,
      });
      createLogger({
        name: 'packs:check-handles',
        level: config.LOG_LEVEL,
        format: config.LOG_FORMAT,
      }).info(result, 'Watchlist handles verified');
    } finally {
      await redis.quit();
    }
  } finally {
    await db.$client.end();
  }
}
try {
  await main();
} catch (err) {
  createLogger({ name: 'packs:check-handles' }).error(
    { err },
    'Watchlist verification failed',
  );
  process.exitCode = 1;
}
