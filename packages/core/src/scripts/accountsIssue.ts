import { createAccounts } from '../accounts/createAccounts.ts';
import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { createDb } from '../db/createDb.ts';
import { createLogger } from '../logger/createLogger.ts';
import { createRedis } from '../queues/createRedis.ts';

const [purpose, email] = process.argv.slice(2);
const config = loadBootstrapConfig();
const logger = createLogger({
  name: 'accounts-issue',
  level: config.LOG_LEVEL,
  format: config.LOG_FORMAT,
});
const db = createDb(config.DATABASE_URL);
const redis = createRedis(config.REDIS_URL);
try {
  const token = await createAccounts({
    db,
    redis,
    now: () => new Date(),
    namespace: 'super-admin:accounts',
  }).issueToken({ purpose, email });
  if (token === null) {
    logger.error(
      'No token issued. Check the purpose, account and bootstrap state.',
    );
    process.exitCode = 1;
  } else {
    const url = new URL(
      purpose === 'password-reset' ? '/reset' : '/bootstrap',
      config.APP_URL,
    );
    url.hash = new URLSearchParams({ token }).toString();
    process.stdout.write(`${url.toString()}\n`);
  }
} catch (err) {
  logger.error({ err }, 'Account token issuance failed');
  process.exitCode = 1;
} finally {
  await redis.quit();
  await db.$client.end();
}
