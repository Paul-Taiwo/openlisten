import { parseArgs } from 'node:util';

import { createDb, createLogger, loadBootstrapConfig } from '@openlisten/core';

import {
  REDRIVE_DONE_LOG,
  REDRIVE_MISMATCH_LOG,
  REDRIVE_USAGE_LOG,
} from './constants.ts';
import { redriveWork } from './redrive/redriveWork.ts';
import { redriveArgsSchema } from './schemas.ts';
import { operatorSettingsRefusal } from './settings/operatorSettingsRefusal.ts';

const logger = createLogger({ name: 'worker:redrive' });
const { values } = parseArgs({
  options: {
    workspace: { type: 'string' },
    family: { type: 'string' },
    project: { type: 'string' },
    'accept-uncertain': { type: 'boolean', default: false },
  },
});
const args = redriveArgsSchema.safeParse(values);
if (!args.success) {
  logger.fatal(REDRIVE_USAGE_LOG);
  process.exit(1);
}

const db = createDb(loadBootstrapConfig().DATABASE_URL);
const refusal = await operatorSettingsRefusal(db, process.env);
if (refusal !== null) {
  logger.fatal(refusal);
  await db.$client.end();
  process.exit(1);
}
const request = {
  workspaceId: args.data.workspace,
  family: args.data.family,
  projectId: args.data.project ?? null,
  acceptUncertain: args.data['accept-uncertain'],
};
const outcome = await redriveWork(db, request, new Date());
if (outcome.status === 'mismatch') {
  logger.fatal(request, REDRIVE_MISMATCH_LOG);
  await db.$client.end();
  process.exit(1);
}
logger.info({ ...request, ...outcome }, REDRIVE_DONE_LOG);
await db.$client.end();
