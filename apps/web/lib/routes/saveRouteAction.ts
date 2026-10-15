'use server';

import { schema } from '@openlisten/core';
import { addRoute, updateRoute } from '@openlisten/outputs';
import { and, eq } from 'drizzle-orm';

import { confirmAdminPassword } from '../auth/confirmAdminPassword.ts';
import { requireSession } from '../auth/requireSession.ts';
import { lockProject } from '../projects/lockProject.ts';
import {
  optionalPasswordSchema,
  projectIdSchema,
  routeChangeSchema,
} from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import type { RouteChange, RouteSaveOutcome } from '../types.ts';
import { planRouteUpdate } from './planRouteUpdate.ts';
import { routeUntouched } from './routeUntouched.ts';

const { routes } = schema;

export async function saveRouteAction(
  projectId: string,
  change: RouteChange,
  password: unknown,
): Promise<RouteSaveOutcome> {
  await requireSession();
  const id = projectIdSchema.safeParse(projectId);
  const parsed = routeChangeSchema.safeParse(change);
  const typed = optionalPasswordSchema.safeParse(password);
  if (!id.success || !parsed.success || !typed.success) return 'invalid';
  const key = serverConfig().ENCRYPTION_KEY;
  if (key === undefined) return 'no-key';
  const request = parsed.data;
  if (request.op === 'update') {
    const touched = await routeUntouched(serverDb(), id.data, request);
    if (touched === 'untouched') return 'ok';
    if (touched === 'missing') return 'missing';
  }
  if (typed.data === null || !(await confirmAdminPassword(typed.data)))
    return 'password';
  return serverDb().transaction(async (tx) => {
    if ((await lockProject(tx, id.data, false)) === null) return 'failed';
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
    if (request.op === 'remove') {
      const removed = await tx
        .delete(routes)
        .where(and(eq(routes.id, request.id), eq(routes.projectId, id.data)))
        .returning({ id: routes.id });
      return removed.length === 0 ? 'missing' : 'ok';
    }
    const plan = await planRouteUpdate(tx, key, id.data, request);
    if (plan.status !== 'changed')
      return plan.status === 'unchanged' ? 'ok' : plan.status;
    await updateRoute(tx, key, request.id, plan.update);
    return 'ok';
  });
}
