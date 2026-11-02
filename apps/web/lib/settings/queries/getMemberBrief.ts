import 'server-only';

import type { WorkspaceContext } from '@openlisten/core';

import type { MemberBrief, ReadyConfig } from '../../types.ts';
import { projectBrief } from '../projectBrief.ts';

export async function getMemberBrief(
  context: WorkspaceContext,
  ready: ReadyConfig,
  projectId: string,
): Promise<MemberBrief> {
  const brief = await projectBrief(ready, projectId);
  return {
    useDefault: brief.useDefault,
    schedule: brief.useDefault ? brief.defaults : brief.schedule,
  };
}
