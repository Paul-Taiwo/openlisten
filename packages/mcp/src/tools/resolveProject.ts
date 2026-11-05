import { schema, type Db, type Project } from '@openlisten/core';
import { and, eq, isNull } from 'drizzle-orm';

import { MCP_PROJECT_REFUSED } from '../constants.ts';
import { projectIdSchema } from '../schemas.ts';
import { McpToolError } from './mcpToolError.ts';

export async function resolveProject(
  db: Db,
  workspaceId: string,
  nameOrId: string | undefined,
): Promise<Project> {
  const all = await db
    .select()
    .from(schema.projects)
    .where(
      and(
        eq(schema.projects.workspaceId, workspaceId),
        eq(schema.projects.draft, false),
        isNull(schema.projects.deletedAt),
        eq(schema.projects.sample, false),
      ),
    );
  const isId = projectIdSchema.safeParse(nameOrId).success;
  const matches =
    nameOrId === undefined
      ? all
      : all.filter((project) =>
          isId ? project.id === nameOrId : project.name === nameOrId,
        );
  const [project] = matches;
  if (project !== undefined && matches.length === 1) return project;
  throw new McpToolError(MCP_PROJECT_REFUSED);
}
