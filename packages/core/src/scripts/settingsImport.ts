import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { createDb } from '../db/createDb.ts';
import { createLogger } from '../logger/createLogger.ts';
import { operatorSettingsSchema } from '../schemas.ts';
import { leftoverEnvKeys } from '../config/leftoverEnvKeys.ts';
import { retiredEnvKeys } from '../config/retiredEnvKeys.ts';
import { RETIRED_ENV_NOTICE } from '../constants.ts';
import { importSettings } from '../settings/importSettings.ts';
import { parseJson } from '../settings/parseJson.ts';

const { values: args } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    limits: { type: 'string' },
  },
});
const dryRun = args['dry-run'];
const config = loadBootstrapConfig();
const logger = createLogger({
  name: 'settings-import',
  level: config.LOG_LEVEL,
  format: config.LOG_FORMAT,
});
const limits = operatorSettingsSchema.shape.limits.safeParse(
  args.limits === undefined
    ? {}
    : parseJson(await readFile(args.limits, 'utf8')),
);
if (!limits.success) {
  logger.error(
    { keys: limits.error.issues.map((issue) => issue.path.join('.')) },
    'The limits file is not valid. Nothing was changed.',
  );
  process.exit(1);
}
const retired = retiredEnvKeys(process.env);
if (retired.length > 0) logger.warn({ keys: retired }, RETIRED_ENV_NOTICE);
const db = createDb(config.DATABASE_URL);
try {
  const outcome = await importSettings(db, process.env, {
    dryRun,
    now: new Date(),
    limits: limits.data,
  });
  if (outcome.status === 'refused') {
    logger.error(
      {
        reason: outcome.reason,
        workspaceId: outcome.workspaceId,
        keys: outcome.keys,
      },
      outcome.reason === 'no-key'
        ? 'Settings import refused. Nothing was changed. Set ENCRYPTION_KEY and retry. If saved settings exist, use the key that sealed them.'
        : 'Settings import refused. Nothing was changed.',
    );
    process.exitCode = 1;
  } else if (outcome.status === 'already') {
    logger.info('Settings were already imported. Nothing was changed.');
  } else if (outcome.status === 'planned') {
    logger.info(
      { plan: outcome.plan },
      'Settings import plan. Nothing was changed.',
    );
  } else {
    logger.info(
      { plan: outcome.plan, ignoredEnvKeys: leftoverEnvKeys(process.env) },
      'Settings imported. Product keys left in .env are now ignored and can be removed.',
    );
  }
} catch (err) {
  logger.error({ err }, 'Settings import failed. Nothing was changed.');
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
