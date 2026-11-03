import 'server-only';

import { effectiveConfig, type PlanLimits } from '@openlisten/core';

import { serverDb } from '../server/serverDb.ts';

export async function currentPlanLimits(
  workspaceId: string,
): Promise<PlanLimits | null> {
  const effective = await effectiveConfig(serverDb(), process.env, workspaceId);
  return effective.status === 'ok' ? effective.plan : null;
}
