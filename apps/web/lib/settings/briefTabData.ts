import 'server-only';

import type { WorkspaceContext } from '@openlisten/core';

import { connectionsData } from '../connections/connectionsData.ts';
import type { BriefTabData } from '../types.ts';
import { projectBrief } from './projectBrief.ts';

export async function briefTabData(
  context: WorkspaceContext,
  projectId: string,
): Promise<BriefTabData> {
  const [brief, connections] = await Promise.all([
    projectBrief(context, projectId),
    connectionsData(context, projectId),
  ]);
  return { ...brief, connections };
}
