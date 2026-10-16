'use server';

import { lockSettings, schema } from '@openlisten/core';
import { addRoute } from '@openlisten/outputs';
import { and, eq, inArray } from 'drizzle-orm';

import { actionScope } from '../auth/actionScope.ts';
import { stepUpGate } from '../auth/stepUpGate.ts';
import { projectIdSchema, routesSaveSchema } from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { currentState } from '../server/currentState.ts';
import { serverDb } from '../server/serverDb.ts';
import { settingsDb } from '../server/settingsDb.ts';
import { lockProject } from '../projects/lockProject.ts';
import type { RoutesSave, RoutesSaveOutcome } from '../types.ts';
import { recoverable } from './recoverable.ts';

const { projects, routes } = schema;

export async function saveRoutesAction(
  projectId: string,
  save: RoutesSave,
): Promise<RoutesSaveOutcome> {
  const context = await actionScope(['manage-routes'], { projectId });
  if (context === null) return 'failed';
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
          .innerJoin(projects, eq(projects.id, routes.projectId))
          .where(
            and(
              eq(projects.workspaceId, context.workspaceId),
              eq(routes.projectId, id.data),
              inArray(routes.id, remove),
            ),
          );
  const scope = await settingsDb(context);
  if (!recoverable(scope.state)) return 'failed';
  const { workspaceId } = scope;
  if (add === null && removable.length === 0) return 'ok';
  const key = serverConfig().ENCRYPTION_KEY;
  if (add !== null && key === undefined) return 'no-key';
  if (add !== null && scope.state !== 'ready') return 'failed';
  const gate = await stepUpGate(context, password);
  if (!gate.proven) return 'password';
  return serverDb().transaction(async (tx) => {
    await lockSettings(tx, workspaceId);
    const state = await currentState(tx, workspaceId);
    if (add === null ? !recoverable(state) : state !== 'ready') return 'failed';
    const project = await lockProject(tx, context, id.data, true);
    if (project === null) return 'finished';
    if (!(await gate.holds(tx, ['manage-routes']))) return 'password';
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
    if (add !== null && key !== undefined)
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
