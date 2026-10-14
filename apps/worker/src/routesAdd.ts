import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';

import { createDb, createLogger, loadConfig, schema } from '@openlisten/core';
import { addRoute } from '@openlisten/outputs';
import { eq, or } from 'drizzle-orm';
import { z } from 'zod';

const logger = createLogger({ name: 'routes:add' });
const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    label: { type: 'string' },
    'min-relevance': { type: 'string' },
    source: { type: 'string' },
  },
});
const config = loadConfig();
const key = config.ENCRYPTION_KEY;
if (key === undefined) {
  logger.fatal('Set ENCRYPTION_KEY before adding routes');
  process.exit(1);
}
if (values.project === undefined) {
  logger.fatal('Pass --project <name or id>');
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
const { projects } = schema;
const projectId = z.uuid().safeParse(values.project);
const matches = await db
  .select({ id: projects.id })
  .from(projects)
  .where(
    projectId.success
      ? or(eq(projects.id, projectId.data), eq(projects.name, values.project))
      : eq(projects.name, values.project),
  );
const [project] = matches;
if (project === undefined || matches.length > 1) {
  logger.fatal(
    { project: values.project, found: matches.length },
    'Name exactly one existing project',
  );
  await db.$client.end();
  process.exit(1);
}
const routeId = await addRoute(db, key, {
  projectId: project.id,
  match: {
    label: values.label,
    minRelevance: values['min-relevance'],
    source: values.source,
  },
  output,
});
logger.info({ routeId, projectId: project.id }, 'Route added');
await db.$client.end();
