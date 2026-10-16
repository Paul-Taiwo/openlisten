import { parseArgs } from 'node:util';
import { z } from 'zod';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { createDb } from '../db/createDb.ts';
import { createLogger } from '../logger/createLogger.ts';
import { checkPackHandles } from '../packs/checkPackHandles.ts';
import { loadPacks } from '../packs/loadPacks.ts';
import { packCodes } from '../packs/packCodes.ts';
import { verifyProjectHandles } from '../packs/verifyProjectHandles.ts';
import { createRedis } from '../queues/createRedis.ts';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { project: { type: 'string' } },
    allowPositionals: false,
  });
  const projectId = z
    .uuid({ error: '--project must be an existing project UUID' })
    .parse(values.project);
  const config = loadBootstrapConfig();
  const logger = createLogger({
    name: 'packs:check-handles',
    level: config.LOG_LEVEL,
    format: config.LOG_FORMAT,
  });
  const packs = await loadPacks(await packCodes());
  const db = createDb(config.DATABASE_URL);
  const redis = createRedis(config.REDIS_URL);
  try {
    const result = await verifyProjectHandles({
      db,
      redis,
      env: process.env,
      projectId,
      packs,
      check: checkPackHandles,
      logger,
      now: () => new Date(),
    });
    logger.info(result, 'Watchlist handles verified');
  } finally {
    await redis.quit();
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
