import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  INVALID_ARGS_EXIT_CODE,
  UNKNOWN_ERROR_CODE,
  createLogger,
  errorCodeSchema,
  loadBootstrapConfigFile,
  runMigrations,
} from '@openlisten/core';

import { migrateArgsSchema } from './schemas.ts';

const logger = createLogger({ name: 'migrate' });

function readArgs() {
  try {
    return migrateArgsSchema.safeParse(
      parseArgs({
        options: {
          'infra-env': {
            type: 'string',
            default: fileURLToPath(new URL('../../../.env', import.meta.url)),
          },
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
const loaded = await loadBootstrapConfigFile(
  args.data['infra-env'],
  process.env,
);
if (loaded.status === 'unreadable') {
  logger.fatal(
    { code: loaded.code },
    'The env file could not be read. Nothing was migrated.',
  );
  process.exit(1);
}
if (loaded.status === 'invalid') {
  logger.fatal(`${loaded.problems}. Nothing was migrated.`);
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
