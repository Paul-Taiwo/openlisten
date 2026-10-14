import { schema, type Db, type Project } from '@openlisten/core';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { McpToolError } from './mcpToolError.ts';

export async function resolveProject(
  db: Db,
  nameOrId: string | undefined,
): Promise<Project> {
  const all = await db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.draft, false));
  const isId = z.uuid().safeParse(nameOrId).success;
  const matches =
    nameOrId === undefined
      ? all
      : all.filter((project) =>
          isId ? project.id === nameOrId : project.name === nameOrId,
        );
  const [project] = matches;
  if (project !== undefined && matches.length === 1) return project;
  const names = all.map((item) => item.name).join(', ') || 'none';
  throw new McpToolError(
    nameOrId === undefined
      ? `Pass a project. Projects: ${names}`
      : `No single project named ${nameOrId}. Projects: ${names}`,
  );
}
