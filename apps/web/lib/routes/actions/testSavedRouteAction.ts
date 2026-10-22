'use server';

import {
  connectedLinearBinding,
  refusalOutcome,
  resolveLinearAccess,
  safeErrorDiagnostic,
  workspaceFetch,
  type DbTransaction,
} from '@openlisten/core';
import {
  checkLinearTeam,
  connectedLinearTransport,
  LinearUncertainError,
  LinearWithdrawnError,
  refreshLinearGrant,
} from '@openlisten/outputs';

import { cookies } from 'next/headers';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import {
  ROUTE_TEST_FAILED_LOG,
  ROUTE_TESTS_KEY,
  ROUTE_TESTS_MAX,
  ROUTE_TESTS_WINDOW_SECONDS,
  SESSION_COOKIE,
} from '../../constants.ts';
import { liveRouteAuthority } from '../../oauth/liveRouteAuthority.ts';
import { testSavedRouteInputSchema } from '../../schemas.ts';
import { runtimeConfig } from '../../server/runtimeConfig.ts';
import { reserveScopedLimit } from '../../server/reserveScopedLimit.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type { RouteTestOutcome } from '../../types.ts';

export async function testSavedRouteAction(
  projectId: string,
  routeId: string,
  password: unknown,
): Promise<RouteTestOutcome> {
  try {
    const admitted = await admitScopedAction(
      ['manage-routes'],
      { projectId },
      testSavedRouteInputSchema,
      { projectId, routeId, password },
    );
    if (admitted.status === 'refused') return 'unavailable';
    if (admitted.status === 'invalid') return 'invalid';
    const { context, input } = admitted;
    const { principal } = context;
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (principal.kind !== 'session' || token === undefined)
      return 'unavailable';
    if ((await settingsDb(context)).state !== 'ready') return 'unavailable';
    const effective = await runtimeConfig(context);
    if (effective.status !== 'ok') return 'unavailable';
    const key = serverConfig().ENCRYPTION_KEY;
    if (key === undefined) return 'unavailable';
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
    const now = () => new Date();
    const live = liveRouteAuthority(token, principal.sessionId);
    const authorize = async (tx: DbTransaction) =>
      (await gate.holds(tx, ['manage-routes'])) &&
      (await live(tx, context.workspaceId));
    const options = {
      timeoutMs: effective.config.OUTPUT_REQUEST_TIMEOUT_MS,
      fetch: workspaceFetch(db, context.workspaceId, 'provider-oauth'),
      now,
    };
    const ready = await resolveLinearAccess(
      db,
      key,
      {
        routeId: input.routeId,
        projectId: input.projectId,
        workspaceId: context.workspaceId,
        now,
        authorize,
      },
      (grant) => refreshLinearGrant(grant, options),
    );
    const binding =
      ready.status === 'ready' ? connectedLinearBinding(ready.binding) : null;
    if (
      ready.status !== 'ready' ||
      binding === null ||
      ready.expiresAt === null
    )
      return ready.status === 'unavailable' && ready.reason === 'request-busy'
        ? 'busy'
        : 'unavailable';
    const transport = connectedLinearTransport(
      db,
      key,
      {
        binding,
        authorization: ready.authorization,
        expiresAt: ready.expiresAt,
        authorize,
      },
      options,
    );
    try {
      const found = await checkLinearTeam(transport);
      if ((await transport.settle(null)) !== 'finished') return 'unavailable';
      return found ? 'ok' : 'failed';
    } catch (error) {
      if (error instanceof LinearWithdrawnError)
        return error.reason === 'request-busy' ? 'busy' : 'unavailable';
      if (error instanceof LinearUncertainError) return 'unavailable';
      const refused = refusalOutcome(error);
      if (refused !== null) return refused;
      throw error;
    }
  } catch (error) {
    serverLogger().error(
      {
        operation: 'destination-test.linear',
        ...safeErrorDiagnostic(error),
      },
      ROUTE_TEST_FAILED_LOG,
    );
    return 'failed';
  }
}
