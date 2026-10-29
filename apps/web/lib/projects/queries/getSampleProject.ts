import 'server-only';

import { schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { serverDb } from '../../server/serverDb.ts';

const { projects } = schema;

export async function getSampleProject(projectId: string): Promise<boolean> {
  const [project] = await serverDb()
    .select({ sample: projects.sample })
    .from(projects)
    .where(eq(projects.id, projectId));
  return project?.sample === true;
}
