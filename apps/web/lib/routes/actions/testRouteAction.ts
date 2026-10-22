'use server';

import { refusalOutcome, workspaceFetch } from '@openlisten/core';
import {
  checkLinearTeam,
  manualLinearTransport,
  sendDigest,
} from '@openlisten/outputs';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { recheckScope } from '../../auth/recheckScope.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import {
  ROUTE_TESTS_KEY,
  ROUTE_TESTS_MAX,
  ROUTE_TESTS_WINDOW_SECONDS,
  TEST_MESSAGE_TEXT,
  TEST_MESSAGE_URL,
  TEST_PROJECT_NAME,
} from '../../constants.ts';
import { testRouteInputSchema } from '../../schemas.ts';
import { runtimeConfig } from '../../server/runtimeConfig.ts';
import { reserveScopedLimit } from '../../server/reserveScopedLimit.ts';
import { serverDb } from '../../server/serverDb.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type { RouteTestOutcome } from '../../types.ts';
import { fixedVendorDestination } from '../fixedVendorDestination.ts';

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
  const { context, input } = admitted;
  if ((await settingsDb(context)).state !== 'ready') return 'unavailable';
  const effective = await runtimeConfig(context);
  if (effective.status !== 'ok') return 'unavailable';
  const gate = fixedVendorDestination(input.output)
    ? null
    : await stepUpGate(context, input.password);
  if (gate?.proven === false) return 'password';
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
  if (
    gate === null
      ? !(await recheckScope(db, context, ['manage-routes']))
      : !(await gate.holds(db, ['manage-routes']))
  )
    return 'unavailable';
  const now = () => new Date();
  const config = input.output;
  const options = {
    timeoutMs: effective.config.OUTPUT_REQUEST_TIMEOUT_MS,
    fetch: workspaceFetch(
      db,
      context.workspaceId,
      config.kind === 'linear' ? 'credentialed' : 'delivery',
    ),
    now,
  };
  try {
    if (config.kind === 'linear')
      return (await checkLinearTeam(
        manualLinearTransport(
          { teamId: config.teamId, authorization: config.apiKey },
          options,
        ),
      ))
        ? 'ok'
        : 'failed';
    await sendDigest(
      config,
      {
        project: { id: TEST_PROJECT_NAME, name: TEST_PROJECT_NAME },
        mentions: [
          {
            id: TEST_PROJECT_NAME,
            url: TEST_MESSAGE_URL,
            sourceType: 'rss',
            author: null,
            text: TEST_MESSAGE_TEXT,
            label: 'other',
            parentLabel: 'other',
            sentiment: 'neutral',
            relevance: 0,
            summary: TEST_MESSAGE_TEXT,
            createdAt: now(),
          },
        ],
      },
      options,
    );
    return 'ok';
  } catch (error) {
    return refusalOutcome(error) ?? 'failed';
  }
}
