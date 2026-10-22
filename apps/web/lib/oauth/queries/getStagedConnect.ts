import 'server-only';

import {
  readStagedConnect,
  type StagedConnectView,
  type WorkspaceContext,
} from '@openlisten/core';

import { serverDb } from '../../server/serverDb.ts';

export async function getStagedConnect(
  context: WorkspaceContext,
  projectId: string,
  intentId: string,
): Promise<StagedConnectView | null> {
  const { principal } = context;
  if (principal.kind !== 'session') return null;
  return readStagedConnect(serverDb(), process.env, {
    intentId,
    projectId,
    actorId: principal.userId,
    sessionId: principal.sessionId,
    now: new Date(),
  });
}
