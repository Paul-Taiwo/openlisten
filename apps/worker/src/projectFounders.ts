import { parseArgs } from 'node:util';

import {
  ROOT_ENV_PATH,
  createDb,
  createLogger,
  loadInfraEnv,
  schema,
  xHandleSchema,
} from '@openlisten/core';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { findProjects } from './projects/findProjects.ts';
import { adminSettingsRefusal } from './settings/adminSettingsRefusal.ts';

const logger = createLogger({ name: 'project:founders' });
const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    handles: { type: 'string', default: '' },
    'infra-env': { type: 'string', default: ROOT_ENV_PATH },
  },
});
if (values.project === undefined) {
  logger.fatal('Pass --project <name or id> and --handles a,b (blank clears)');
  process.exit(1);
}
const handles = z.array(xHandleSchema).safeParse(
  values.handles
    .split(',')
    .map((handle) => handle.trim().replace(/^@/, ''))
    .filter(Boolean),
);
if (!handles.success) {
  logger.fatal('Handles must be valid X handles (letters, digits and _)');
  process.exit(1);
}

const infra = await loadInfraEnv(values['infra-env'], process.env);
if (infra.status === 'refused') {
  logger.fatal(`${infra.reason}. No founders were changed.`);
  process.exit(1);
}
const db = createDb(infra.config.DATABASE_URL);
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
await db
  .update(schema.projects)
  .set({ founderHandles: handles.data })
  .where(eq(schema.projects.id, project.id));
logger.info(
  { projectId: project.id, founderHandles: handles.data },
  'Founder handles saved',
);
await db.$client.end();
