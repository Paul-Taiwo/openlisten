import 'server-only';

import type { WorkspaceContext } from '@openlisten/core';

import { getConnections } from '../../connections/queries/getConnections.ts';
import type { BriefTabData, ReadyConfig } from '../../types.ts';
import { projectBrief } from '../projectBrief.ts';

export async function getBriefTab(
  context: WorkspaceContext,
  ready: ReadyConfig,
  projectId: string,
): Promise<BriefTabData> {
  const [brief, connections] = await Promise.all([
    projectBrief(ready, projectId),
    getConnections(context, projectId),
  ]);
  return { ...brief, connections };
}
