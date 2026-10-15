'use server';

import { schema } from '@openlisten/core';
import { addRoute } from '@openlisten/outputs';
import { and, eq, inArray } from 'drizzle-orm';

import { confirmAdminPassword } from '../auth/confirmAdminPassword.ts';
import { requireSession } from '../auth/requireSession.ts';
import { projectIdSchema, routesSaveSchema } from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import { lockProject } from '../projects/lockProject.ts';
import type { RoutesSave, RoutesSaveOutcome } from '../types.ts';

const { routes } = schema;

export async function saveRoutesAction(
  projectId: string,
  save: RoutesSave,
): Promise<RoutesSaveOutcome> {
  await requireSession();
  const id = projectIdSchema.safeParse(projectId);
  const parsed = routesSaveSchema.safeParse(save);
  if (!id.success || !parsed.success) return 'invalid';
  const { add, remove, password } = parsed.data;
  const removable =
    remove.length === 0
      ? []
      : await serverDb()
          .select({ id: routes.id })
          .from(routes)
          .where(
            and(eq(routes.projectId, id.data), inArray(routes.id, remove)),
          );
  if (add === null && removable.length === 0) return 'ok';
  const key = serverConfig().ENCRYPTION_KEY;
  if (key === undefined) return 'no-key';
  if (password === null || !(await confirmAdminPassword(password)))
    return 'password';
  return serverDb().transaction(async (tx) => {
    if ((await lockProject(tx, id.data, true)) === null) return 'finished';
    if (removable.length > 0)
      await tx.delete(routes).where(
        and(
          eq(routes.projectId, id.data),
          inArray(
            routes.id,
            removable.map((route) => route.id),
          ),
        ),
      );
    if (add !== null)
      await addRoute(tx, key, {
        projectId: id.data,
        name: add.name,
        match: add.match,
        output: add.output,
        briefs: add.output.kind === 'linear' ? false : add.briefs,
      });
    return 'ok';
  });
}
