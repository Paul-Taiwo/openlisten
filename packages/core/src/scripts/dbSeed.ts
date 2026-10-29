import { parseArgs } from 'node:util';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { INVALID_ARGS_EXIT_CODE } from '../constants.ts';
import { createDb } from '../db/createDb.ts';
import { createLogger } from '../logger/createLogger.ts';
import { loadSampleData } from '../samples/loadSampleData.ts';
import { seedArgsSchema } from '../schemas.ts';

const logger = createLogger({ name: 'db:seed' });
const parsed = seedArgsSchema.safeParse(
  parseArgs({
    options: { workspace: { type: 'string' } },
    strict: false,
    allowPositionals: false,
  }).values,
);
if (!parsed.success) {
  logger.error('Pass --workspace <uuid>. Nothing was changed.');
  process.exit(INVALID_ARGS_EXIT_CODE);
}
const db = createDb(loadBootstrapConfig().DATABASE_URL);
try {
  const projectId = await loadSampleData(db, {
    workspaceId: parsed.data.workspace,
    now: new Date(),
    authorize: () => Promise.resolve(true),
  });
  logger.info({ projectId }, 'Sample project ready');
} catch (err) {
  logger.error({ err }, 'Seeding failed');
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
