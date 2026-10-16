'use server';

import { lockSettings, schema } from '@openlisten/core';
import { addRoute, updateRoute } from '@openlisten/outputs';
import { and, eq } from 'drizzle-orm';

import { actionScope } from '../auth/actionScope.ts';
import { stepUpGate } from '../auth/stepUpGate.ts';
import { lockProject } from '../projects/lockProject.ts';
import {
  optionalPasswordSchema,
  projectIdSchema,
  routeChangeSchema,
} from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { currentState } from '../server/currentState.ts';
import { serverDb } from '../server/serverDb.ts';
import { settingsDb } from '../server/settingsDb.ts';
import type { RouteChange, RouteSaveOutcome } from '../types.ts';
import { planRouteUpdate } from './planRouteUpdate.ts';
import { recoverable } from './recoverable.ts';
import { routeUntouched } from './routeUntouched.ts';

const { routes } = schema;

export async function saveRouteAction(
  projectId: string,
  change: RouteChange,
  password: unknown,
): Promise<RouteSaveOutcome> {
  const context = await actionScope(['manage-routes'], { projectId });
  if (context === null) return 'failed';
  const id = projectIdSchema.safeParse(projectId);
  const parsed = routeChangeSchema.safeParse(change);
  const typed = optionalPasswordSchema.safeParse(password);
  if (!id.success || !parsed.success || !typed.success) return 'invalid';
  const request = parsed.data;
  const scope = await settingsDb(context);
  if (!recoverable(scope.state)) return 'failed';
  const { workspaceId } = scope;
  const key = serverConfig().ENCRYPTION_KEY;
  const writes = request.op !== 'remove';
  if (writes && key === undefined) return 'no-key';
  if (writes && scope.state !== 'ready') return 'failed';
  if (request.op === 'update') {
    const touched = await routeUntouched(
      serverDb(),
      context.workspaceId,
      id.data,
      request,
    );
    if (touched === 'untouched') return 'ok';
    if (touched === 'missing') return 'missing';
  }
  const gate = await stepUpGate(context, typed.data);
  if (!gate.proven) return 'password';
  return serverDb().transaction(async (tx) => {
    await lockSettings(tx, workspaceId);
    const state = await currentState(tx, workspaceId);
    if (writes ? state !== 'ready' : !recoverable(state)) return 'failed';
    const project = await lockProject(tx, context, id.data, false);
    if (project === null) return 'failed';
    if (!(await gate.holds(tx, ['manage-routes']))) return 'password';
    if (request.op === 'remove') {
      const removed = await tx
        .delete(routes)
        .where(and(eq(routes.id, request.id), eq(routes.projectId, id.data)))
        .returning({ id: routes.id });
      return removed.length === 0 ? 'missing' : 'ok';
    }
    if (key === undefined) return 'no-key';
    if (request.op === 'add') {
      await addRoute(tx, key, {
        projectId: id.data,
        name: request.route.name,
        match: request.route.match,
        output: request.route.output,
        briefs:
          request.route.output.kind === 'linear' ? false : request.route.briefs,
      });
      return 'ok';
    }
    const plan = await planRouteUpdate(
      tx,
      key,
      project.workspaceId,
      id.data,
      request,
    );
    if (plan.status !== 'changed')
      return plan.status === 'unchanged' ? 'ok' : plan.status;
    await updateRoute(tx, key, request.id, plan.update);
    return 'ok';
  });
}
