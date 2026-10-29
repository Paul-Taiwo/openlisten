import { parseArgs } from 'node:util';

import {
  INVALID_ARGS_EXIT_CODE,
  ROOT_ENV_PATH,
  UNKNOWN_ERROR_CODE,
  createLogger,
  errorCodeSchema,
  loadInfraEnv,
  runMigrations,
} from '@openlisten/core';

import { infraArgsSchema } from './schemas.ts';

const logger = createLogger({ name: 'migrate' });

function readArgs() {
  try {
    return infraArgsSchema.safeParse(
      parseArgs({
        options: {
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

const args = readArgs();
if (!args?.success) {
  logger.fatal('Pass at most --infra-env <path>. Nothing was migrated.');
  process.exit(INVALID_ARGS_EXIT_CODE);
}
const loaded = await loadInfraEnv(args.data['infra-env'], process.env);
if (loaded.status === 'refused') {
  logger.fatal(`${loaded.reason}. Nothing was migrated.`);
  process.exit(1);
}
try {
  await runMigrations(loaded.config.DATABASE_URL);
  logger.info('Migrations applied');
} catch (error) {
  logger.fatal(
    { code: errorCodeSchema.safeParse(error).data?.code ?? UNKNOWN_ERROR_CODE },
    'Migrations failed.',
  );
  process.exit(1);
}
