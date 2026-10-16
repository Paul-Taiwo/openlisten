import 'server-only';

import type { WorkspaceContext } from '@openlisten/core';

import { connectionsData } from '../connections/connectionsData.ts';
import type { BriefTabData, ReadyConfig } from '../types.ts';
import { projectBrief } from './projectBrief.ts';

export async function briefTabData(
  context: WorkspaceContext,
  ready: ReadyConfig,
  projectId: string,
): Promise<BriefTabData> {
  const [brief, connections] = await Promise.all([
    projectBrief(ready, projectId),
    connectionsData(context, projectId),
  ]);
  return { ...brief, connections };
}
