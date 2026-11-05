import { schema, type Db, type Project } from '@openlisten/core';
import { and, eq, isNull, or } from 'drizzle-orm';
import { z } from 'zod';

const { projects } = schema;

export async function findProjects(
  db: Db,
  nameOrId: string,
): Promise<Pick<Project, 'id'>[]> {
  const id = z.uuid().safeParse(nameOrId);
  return db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.draft, false),
        isNull(projects.deletedAt),
        eq(projects.sample, false),
        id.success
          ? or(eq(projects.id, id.data), eq(projects.name, nameOrId))
          : eq(projects.name, nameOrId),
      ),
    );
}
