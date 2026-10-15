import { createAccounts } from '../accounts/createAccounts.ts';
import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { ACCOUNT_WEB_NAMESPACE } from '../constants.ts';
import { createDb } from '../db/createDb.ts';
import { createLogger } from '../logger/createLogger.ts';
import { createRedis } from '../queues/createRedis.ts';

const [email, address] = process.argv.slice(2);
const config = loadBootstrapConfig();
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
