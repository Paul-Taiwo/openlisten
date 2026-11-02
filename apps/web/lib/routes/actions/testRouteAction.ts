'use server';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { authorizeChange } from '../../auth/authorizeChange.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import {
  ROUTE_TESTS_KEY,
  ROUTE_TESTS_MAX,
  ROUTE_TESTS_WINDOW_SECONDS,
} from '../../constants.ts';
import { testRouteInputSchema } from '../../schemas.ts';
import { runtimeConfig } from '../../server/runtimeConfig.ts';
import { reserveScopedLimit } from '../../server/reserveScopedLimit.ts';
import { serverDb } from '../../server/serverDb.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type { RouteTestOutcome } from '../../types.ts';
import { sendRouteTest } from '../sendRouteTest.ts';
import { getSampleProject } from '../../projects/queries/getSampleProject.ts';

export async function testRouteAction(
  projectId: string,
  output: unknown,
  password: unknown,
): Promise<RouteTestOutcome> {
  const admitted = await admitScopedAction(
    ['manage-routes'],
    { projectId },
    testRouteInputSchema,
    { projectId, output, password },
  );
  if (admitted.status === 'refused') return 'unavailable';
  if (admitted.status === 'invalid') return 'invalid';
  if (await getSampleProject(projectId)) return 'unavailable';
  const { context, input } = admitted;
  if ((await settingsDb(context)).state !== 'ready') return 'unavailable';
  const effective = await runtimeConfig(context);
  if (effective.status !== 'ok') return 'unavailable';
  const gate = await stepUpGate(context, input.password);
  if (!gate.proven) return 'password';
  if (
    !(await reserveScopedLimit(
      ROUTE_TESTS_KEY,
      context.workspaceId,
      ROUTE_TESTS_MAX,
      ROUTE_TESTS_WINDOW_SECONDS,
    ))
  )
    return 'busy';
  const db = serverDb();
  if ((await authorizeChange(gate, db, ['manage-routes'], true)) !== 'ok')
    return 'unavailable';
  return sendRouteTest(
    db,
    context.workspaceId,
    input.output,
    effective.config.OUTPUT_REQUEST_TIMEOUT_MS,
  );
}
