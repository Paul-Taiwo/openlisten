import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';

import {
  ROOT_ENV_PATH,
  createDb,
  createLogger,
  loadInfraEnv,
} from '@openlisten/core';
import { RouteLimitError, addRoute } from '@openlisten/outputs';
import { z } from 'zod';

import { BRIEF_SWITCH } from './constants.ts';
import { findProjects } from './projects/findProjects.ts';
import { projectWorkspace } from './projects/projectWorkspace.ts';
import { adminSettingsRefusal } from './settings/adminSettingsRefusal.ts';

const logger = createLogger({ name: 'routes:add' });
const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    label: { type: 'string' },
    'min-relevance': { type: 'string' },
    source: { type: 'string' },
    briefs: { type: 'string', default: 'on' },
    'infra-env': { type: 'string', default: ROOT_ENV_PATH },
  },
});
if (!z.enum(BRIEF_SWITCH).safeParse(values.briefs).success) {
  logger.fatal('Pass --briefs on or --briefs off');
  process.exit(1);
}
if (values.project === undefined) {
  logger.fatal('Pass --project <name or id>');
  process.exit(1);
}
const infra = await loadInfraEnv(values['infra-env'], process.env);
if (infra.status === 'refused') {
  logger.fatal(`${infra.reason}. No route was added.`);
  process.exit(1);
}
const { config } = infra;
const key = config.ENCRYPTION_KEY;
if (key === undefined) {
  logger.fatal('Set ENCRYPTION_KEY before adding routes');
  process.exit(1);
}

let output: unknown;
try {
  output = JSON.parse(await text(process.stdin));
} catch {
  logger.fatal('Pipe the output config to stdin as JSON');
  process.exit(1);
}

const db = createDb(config.DATABASE_URL);
const refusal = await adminSettingsRefusal(db, process.env);
if (refusal !== null) {
  logger.fatal(refusal);
  await db.$client.end();
  process.exit(1);
}
const matches = await findProjects(db, values.project);
const [project] = matches;
if (project === undefined || matches.length > 1) {
  logger.fatal(
    { project: values.project, found: matches.length },
    'Name exactly one existing project',
  );
  await db.$client.end();
  process.exit(1);
}
const workspaceId = await projectWorkspace(db, project.id);
if (workspaceId === null) {
  logger.fatal({ projectId: project.id }, 'Project has no workspace');
  await db.$client.end();
  process.exit(1);
}
let routeId: string;
try {
  routeId = await db.transaction((tx) =>
    addRoute(tx, key, {
      projectId: project.id,
      match: {
        label: values.label,
        minRelevance: values['min-relevance'],
        source: values.source,
      },
      output,
      briefs: values.briefs === 'on',
    }),
  );
} catch (error) {
  if (!(error instanceof RouteLimitError)) throw error;
  logger.fatal({ projectId: project.id }, error.message);
  await db.$client.end();
  process.exit(1);
}
logger.info({ routeId, projectId: project.id }, 'Route added');
await db.$client.end();
