import { parseArgs } from 'node:util';

import { createAccounts } from '../accounts/createAccounts.ts';
import { loadInfraEnv } from '../config/loadInfraEnv.ts';
import { INVALID_ARGS_EXIT_CODE, ROOT_ENV_PATH } from '../constants.ts';
import { createDb } from '../db/createDb.ts';
import { createLogger } from '../logger/createLogger.ts';
import { createRedis } from '../queues/createRedis.ts';
import { accountsIssueArgsSchema } from '../schemas.ts';

function readArgs() {
  try {
    const { values, positionals } = parseArgs({
      options: { 'infra-env': { type: 'string', default: ROOT_ENV_PATH } },
      strict: true,
      allowPositionals: true,
    });
    const parsed = accountsIssueArgsSchema.safeParse(positionals);
    return parsed.success
      ? { infraEnv: values['infra-env'], args: parsed.data }
      : null;
  } catch {
    return null;
  }
}

const parsed = readArgs();
if (parsed === null) {
  createLogger({ name: 'accounts-issue' }).error(
    'Pass bootstrap, or password-reset <email>. No token issued.',
  );
  process.exit(INVALID_ARGS_EXIT_CODE);
}
const { infraEnv, args } = parsed;
const [purpose, email] = args;
const infra = await loadInfraEnv(infraEnv, process.env);
if (infra.status === 'refused') {
  createLogger({ name: 'accounts-issue' }).error(
    `${infra.reason}. No token issued.`,
  );
  process.exit(1);
}
const { config } = infra;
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
