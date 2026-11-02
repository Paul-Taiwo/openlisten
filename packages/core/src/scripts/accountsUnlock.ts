import { parseArgs } from 'node:util';

import { createAccounts } from '../accounts/createAccounts.ts';
import { loadInfraEnv } from '../config/loadInfraEnv.ts';
import {
  ACCOUNT_WEB_NAMESPACE,
  INVALID_ARGS_EXIT_CODE,
  ROOT_ENV_PATH,
} from '../constants.ts';
import { createDb } from '../db/createDb.ts';
import { createLogger } from '../logger/createLogger.ts';
import { createRedis } from '../queues/createRedis.ts';
import { accountsUnlockArgsSchema } from '../schemas.ts';

function readArgs() {
  try {
    const { values, positionals } = parseArgs({
      options: { 'infra-env': { type: 'string', default: ROOT_ENV_PATH } },
      strict: true,
      allowPositionals: true,
    });
    const parsed = accountsUnlockArgsSchema.safeParse(positionals);
    return parsed.success
      ? { infraEnv: values['infra-env'], args: parsed.data }
      : null;
  } catch {
    return null;
  }
}

const parsed = readArgs();
if (parsed === null) {
  createLogger({ name: 'accounts-unlock' }).error(
    'Pass <email> and an optional trusted client address. No counters cleared.',
  );
  process.exit(INVALID_ARGS_EXIT_CODE);
}
const { infraEnv, args } = parsed;
const [email, address] = args;
const infra = await loadInfraEnv(infraEnv, process.env);
if (infra.status === 'refused') {
  createLogger({ name: 'accounts-unlock' }).error(
    `${infra.reason}. No counters cleared.`,
  );
  process.exit(1);
}
const { config } = infra;
const logger = createLogger({
  name: 'accounts-unlock',
  level: config.LOG_LEVEL,
  format: config.LOG_FORMAT,
});
const db = createDb(config.DATABASE_URL);
const redis = createRedis(config.REDIS_URL);
try {
  const unlocked = await createAccounts({
    db,
    redis,
    namespace: ACCOUNT_WEB_NAMESPACE,
    now: () => new Date(),
  }).unlockAccount({ email, address });
  if (!unlocked) {
    logger.error(
      'No counters cleared. Supply an account email and optional trusted client address.',
    );
    process.exitCode = 1;
  } else
    logger.info(
      'Current account attempt counters cleared. Authentication and token checks still apply.',
    );
} catch (err) {
  logger.error({ err }, 'Account unlock failed');
  process.exitCode = 1;
} finally {
  await redis.quit();
  await db.$client.end();
}
