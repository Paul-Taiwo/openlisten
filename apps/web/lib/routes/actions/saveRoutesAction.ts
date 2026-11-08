'use server';

import {
  lockSettings,
  removeDestination,
  schema,
  type DbTransaction,
} from '@openlisten/core';
import { RouteLimitError, addRoute } from '@openlisten/outputs';
import { and, eq, inArray } from 'drizzle-orm';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { authorizeChange } from '../../auth/authorizeChange.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import { saveRoutesInputSchema } from '../../schemas.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { currentState } from '../../server/currentState.ts';
import { serverDb } from '../../server/serverDb.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import { lockProject } from '../../projects/lockProject.ts';
import type { RoutesSave, RoutesSaveOutcome } from '../../types.ts';
import { recoverable } from '../recoverable.ts';
import { getSampleProject } from '../../projects/queries/getSampleProject.ts';

const { projects, routes } = schema;

export async function saveRoutesAction(
  projectId: string,
  save: RoutesSave,
): Promise<RoutesSaveOutcome> {
  const admitted = await admitScopedAction(
    ['manage-routes'],
    { projectId },
    saveRoutesInputSchema,
    { projectId, save },
  );
  if (admitted.status === 'refused') return 'failed';
  if (admitted.status === 'invalid') return 'invalid';
  if (await getSampleProject(projectId)) return 'failed';
  const { context, input } = admitted;
  const { add, remove, password } = input.save;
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
              eq(routes.projectId, input.projectId),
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
  const sensitive = add !== null;
  const gate = await stepUpGate(context, sensitive ? password : null);
  if (sensitive && !gate.proven) return 'password';
  const authorizeConnected = (tx: DbTransaction) =>
    gate.live(tx, ['manage-routes']);
  return serverDb()
    .transaction(async (tx) => {
      await lockSettings(tx, workspaceId);
      const state = await currentState(tx, workspaceId);
      if (add === null ? !recoverable(state) : state !== 'ready')
        return 'failed';
      const project = await lockProject(tx, context, input.projectId, true);
      if (project === null) return 'finished';
      const authorized = await authorizeChange(
        gate,
        tx,
        ['manage-routes'],
        sensitive,
      );
      if (authorized !== 'ok') return authorized;
      const selected =
        removable.length === 0
          ? []
          : await tx
              .select({ id: routes.id, connectionId: routes.connectionId })
              .from(routes)
              .where(
                and(
                  eq(routes.projectId, input.projectId),
                  inArray(
                    routes.id,
                    removable.map(({ id }) => id),
                  ),
                ),
              );
      if (selected.some(({ connectionId }) => connectionId !== null))
        return 'connected';
      for (const route of selected) {
        const removal = await removeDestination(tx, key, {
          routeId: route.id,
          projectId: input.projectId,
          workspaceId,
          actorId: context.principal.userId,
          now: new Date(),
          authorizeConnected,
        });
        if (removal !== 'removed' && removal !== 'missing')
          throw new Error('A manual destination was not removed');
      }
      if (add !== null && key !== undefined)
        await addRoute(tx, key, {
          projectId: input.projectId,
          name: add.name,
          match: add.match,
          output: add.output,
          briefs: add.output.kind === 'linear' ? false : add.briefs,
        });
      return 'ok';
    })
    .catch((error: unknown) => {
      if (error instanceof RouteLimitError) return 'full' as const;
      throw error;
    });
}
