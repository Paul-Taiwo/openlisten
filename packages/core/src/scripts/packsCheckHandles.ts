import { parseArgs } from 'node:util';
import { z } from 'zod';

import { loadInfraEnv } from '../config/loadInfraEnv.ts';
import { ROOT_ENV_PATH } from '../constants.ts';
import { createDb } from '../db/createDb.ts';
import { createLogger } from '../logger/createLogger.ts';
import { checkPackHandles } from '../packs/checkPackHandles.ts';
import { loadPacks } from '../packs/loadPacks.ts';
import { packCodes } from '../packs/packCodes.ts';
import { verifyProjectHandles } from '../packs/verifyProjectHandles.ts';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      project: { type: 'string' },
      'infra-env': { type: 'string', default: ROOT_ENV_PATH },
    },
    allowPositionals: false,
  });
  const projectId = z
    .uuid({ error: '--project must be an existing project UUID' })
    .parse(values.project);
  const infra = await loadInfraEnv(values['infra-env'], process.env);
  if (infra.status === 'refused') throw new Error(infra.reason);
  const { config } = infra;
  const logger = createLogger({
    name: 'packs:check-handles',
    level: config.LOG_LEVEL,
    format: config.LOG_FORMAT,
  });
  const packs = await loadPacks(await packCodes());
  const db = createDb(config.DATABASE_URL);
  try {
    const result = await verifyProjectHandles({
      db,
      env: process.env,
      projectId,
      packs,
      check: checkPackHandles,
      logger,
      now: () => new Date(),
    });
    logger.info(result, 'Watchlist handles verified');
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
