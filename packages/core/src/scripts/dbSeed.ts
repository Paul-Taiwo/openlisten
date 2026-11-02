import { parseArgs } from 'node:util';

import { loadInfraEnv } from '../config/loadInfraEnv.ts';
import { INVALID_ARGS_EXIT_CODE, ROOT_ENV_PATH } from '../constants.ts';
import { createDb } from '../db/createDb.ts';
import { createLogger } from '../logger/createLogger.ts';
import { loadSampleData } from '../samples/loadSampleData.ts';
import { seedArgsSchema } from '../schemas.ts';

const logger = createLogger({ name: 'db:seed' });
function readArgs() {
  try {
    return seedArgsSchema.safeParse(
      parseArgs({
        options: {
          workspace: { type: 'string' },
          'infra-env': { type: 'string', default: ROOT_ENV_PATH },
        },
        strict: true,
        allowPositionals: false,
      }).values,
    );
  } catch {
    return null;
  }
}

const parsed = readArgs();
if (!parsed?.success) {
  logger.error('Pass --workspace <uuid>. Nothing was changed.');
  process.exit(INVALID_ARGS_EXIT_CODE);
}
const infra = await loadInfraEnv(parsed.data['infra-env'], process.env);
if (infra.status === 'refused') {
  logger.error(`${infra.reason}. Nothing was changed.`);
  process.exit(1);
}
const db = createDb(infra.config.DATABASE_URL);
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
