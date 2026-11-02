import { parseArgs } from 'node:util';

import { loadInfraEnv } from '../config/loadInfraEnv.ts';
import {
  INVALID_ARGS_EXIT_CODE,
  ROOT_ENV_PATH,
  SETTINGS_RESET_EFFECT,
} from '../constants.ts';
import { createDb } from '../db/createDb.ts';
import { createLogger } from '../logger/createLogger.ts';
import { settingsResetArgsSchema } from '../schemas.ts';
import { resetEligibility } from '../settings/resetEligibility.ts';
import { resetSettings } from '../settings/resetSettings.ts';

function readArgs() {
  try {
    return settingsResetArgsSchema.safeParse(
      parseArgs({
        options: {
          workspace: { type: 'string' },
          'dry-run': { type: 'boolean', default: false },
          yes: { type: 'boolean', default: false },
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
  createLogger({ name: 'settings-reset' }).error(
    'Pass --workspace <uuid> with either --dry-run or --yes. Nothing was changed.',
  );
  process.exit(INVALID_ARGS_EXIT_CODE);
}
const infra = await loadInfraEnv(parsed.data['infra-env'], process.env);
if (infra.status === 'refused') {
  createLogger({ name: 'settings-reset' }).error(
    `${infra.reason}. Nothing was changed.`,
  );
  process.exit(1);
}
const { config } = infra;
const logger = createLogger({
  name: 'settings-reset',
  level: config.LOG_LEVEL,
  format: config.LOG_FORMAT,
});
const workspaceId = parsed.data.workspace;
const key = config.ENCRYPTION_KEY;
if (key === undefined) {
  logger.error(
    'ENCRYPTION_KEY is not set. Set the key new settings should use, then retry. Nothing was changed.',
  );
  process.exit(1);
}
const db = createDb(config.DATABASE_URL);
try {
  const eligibility = await resetEligibility(db, key, workspaceId);
  if (eligibility.status !== 'eligible') {
    logger.error(
      { workspaceId, reason: eligibility.status },
      {
        missing: 'This workspace has no saved settings. Nothing was changed.',
        healthy:
          'Saved settings can be read with the current key, so they were not reset. Nothing was changed.',
      }[eligibility.status],
    );
    process.exitCode = 1;
  } else if (parsed.data['dry-run']) {
    logger.info(
      { workspaceId, revision: eligibility.revision },
      `Saved settings can't be read and can be reset. ${SETTINGS_RESET_EFFECT} Run again with --yes to reset. Nothing was changed.`,
    );
  } else {
    const outcome = await resetSettings(
      db,
      key,
      workspaceId,
      eligibility.revision,
      new Date(),
    );
    if (outcome === 'ok')
      logger.info(
        { workspaceId },
        `Saved settings reset. ${SETTINGS_RESET_EFFECT} Owners can enter keys again in Settings.`,
      );
    else {
      logger.error(
        { workspaceId, reason: outcome },
        'Saved settings changed while resetting. Run the dry run again. Nothing was changed.',
      );
      process.exitCode = 1;
    }
  }
} catch {
  logger.error(
    { workspaceId, reason: 'failed' },
    'Settings reset failed. Nothing was changed.',
  );
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
