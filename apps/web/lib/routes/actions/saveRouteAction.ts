'use server';

import {
  lockSettings,
  removeDestination,
  type Capability,
  type DbTransaction,
} from '@openlisten/core';
import { RouteLimitError, addRoute, updateRoute } from '@openlisten/outputs';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { authorizeChange } from '../../auth/authorizeChange.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import { lockProject } from '../../projects/lockProject.ts';
import { saveRouteInputSchema } from '../../schemas.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { currentState } from '../../server/currentState.ts';
import { serverDb } from '../../server/serverDb.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type { RouteChange, RouteSaveOutcome } from '../../types.ts';
import { destinationSubmitted } from '../destinationSubmitted.ts';
import { planRouteUpdate } from '../planRouteUpdate.ts';
import { recoverable } from '../recoverable.ts';
import { routeUntouched } from '../routeUntouched.ts';
import { getSampleProject } from '../../projects/queries/getSampleProject.ts';

export async function saveRouteAction(
  projectId: string,
  change: RouteChange,
  password: unknown,
): Promise<RouteSaveOutcome> {
  const admitted = await admitScopedAction(
    ['manage-routes'],
    { projectId },
    saveRouteInputSchema,
    { projectId, change, password },
  );
  if (admitted.status === 'refused') return 'failed';
  if (admitted.status === 'invalid') return 'invalid';
  if (await getSampleProject(projectId)) return 'failed';
  const { context, input } = admitted;
  const request = input.change;
  const scope = await settingsDb(context);
  if (!recoverable(scope.state)) return 'failed';
  const { workspaceId } = scope;
  const key = serverConfig().ENCRYPTION_KEY;
  const writes = request.op !== 'remove';
  if (writes && key === undefined) return 'no-key';
  if (writes && scope.state !== 'ready') return 'failed';
  const caps: Capability[] = ['manage-routes'];
  let sensitive = request.op === 'add';
  if (request.op === 'update' && key !== undefined) {
    const touched = await routeUntouched(
      serverDb(),
      context.workspaceId,
      input.projectId,
      request,
    );
    if (touched === 'untouched') return 'ok';
    if (touched === 'missing') return 'missing';
    const plan = await planRouteUpdate(
      serverDb(),
      key,
      workspaceId,
      input.projectId,
      request,
    );
    sensitive =
      destinationSubmitted(request.output) ||
      (plan.status === 'changed' && plan.outputChanged);
  }
  const gate = await stepUpGate(context, sensitive ? input.password : null);
  if (sensitive && !gate.proven) return 'password';
  const authorizeConnected = (tx: DbTransaction) => gate.live(tx, caps);
  return serverDb()
    .transaction(async (tx) => {
      await lockSettings(tx, workspaceId);
      const state = await currentState(tx, workspaceId);
      if (writes ? state !== 'ready' : !recoverable(state)) return 'failed';
      const project = await lockProject(tx, context, input.projectId, false);
      if (project === null) return 'failed';
      if (request.op === 'remove') {
        if ((await authorizeChange(gate, tx, caps, false)) !== 'ok')
          return 'failed';
        const removal = await removeDestination(tx, key, {
          routeId: request.id,
          projectId: input.projectId,
          workspaceId,
          actorId: context.principal.userId,
          now: new Date(),
          authorizeConnected,
        });
        if (removal === 'refused') return 'failed';
        return removal === 'removed' ? 'ok' : removal;
      }
      if (key === undefined) return 'no-key';
      if (request.op === 'add') {
        const authorized = await authorizeChange(gate, tx, caps, true);
        if (authorized !== 'ok') return authorized;
        await addRoute(tx, key, {
          projectId: input.projectId,
          name: request.route.name,
          match: request.route.match,
          output: request.route.output,
          briefs:
            request.route.output.kind === 'linear'
              ? false
              : request.route.briefs,
        });
        return 'ok';
      }
      const plan = await planRouteUpdate(
        tx,
        key,
        project.workspaceId,
        input.projectId,
        request,
      );
      if (plan.status !== 'changed')
        return plan.status === 'unchanged' ? 'ok' : plan.status;
      const authorized = await authorizeChange(
        gate,
        tx,
        caps,
        destinationSubmitted(request.output) || plan.outputChanged,
      );
      if (authorized !== 'ok') return authorized;
      await updateRoute(tx, key, request.id, plan.update);
      return 'ok';
    })
    .catch((error: unknown) => {
      if (error instanceof RouteLimitError) return 'full' as const;
      throw error;
    });
}
