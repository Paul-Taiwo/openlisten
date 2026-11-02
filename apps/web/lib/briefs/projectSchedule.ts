import 'server-only';

import type { BriefSchedule, WorkspaceContext } from '@openlisten/core';

import { readyConfig } from '../server/readyConfig.ts';
import { projectBrief } from '../settings/projectBrief.ts';

export async function projectSchedule(
  context: WorkspaceContext,
  projectId: string,
): Promise<BriefSchedule | null> {
  const ready = await readyConfig(context);
  return ready === null
    ? null
    : (await projectBrief(ready, projectId)).schedule;
}
