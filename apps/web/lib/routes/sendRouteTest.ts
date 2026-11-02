import 'server-only';

import { refusalOutcome, workspaceFetch, type Db } from '@openlisten/core';
import {
  checkLinearTeam,
  manualLinearTransport,
  sendDigest,
  type ManualOutputConfig,
} from '@openlisten/outputs';

import {
  TEST_MESSAGE_TEXT,
  TEST_MESSAGE_URL,
  TEST_PROJECT_NAME,
} from '../constants.ts';
import type { RouteTestOutcome } from '../types.ts';

export async function sendRouteTest(
  db: Db,
  workspaceId: string,
  config: ManualOutputConfig,
  timeoutMs: number,
): Promise<RouteTestOutcome> {
  const now = () => new Date();
  const options = {
    timeoutMs,
    fetch: workspaceFetch(
      db,
      workspaceId,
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
