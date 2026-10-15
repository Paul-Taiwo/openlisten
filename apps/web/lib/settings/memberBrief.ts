import 'server-only';

import type { WorkspaceContext } from '@openlisten/core';

import type { MemberBrief } from '../types.ts';
import { projectBrief } from './projectBrief.ts';

export async function memberBrief(
  context: WorkspaceContext,
  projectId: string,
): Promise<MemberBrief> {
  const brief = await projectBrief(context, projectId);
  return {
    useDefault: brief.useDefault,
    schedule: brief.useDefault ? brief.defaults : brief.schedule,
  };
}
