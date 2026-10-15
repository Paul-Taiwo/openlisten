import 'server-only';

import type { WorkspaceContext } from '@openlisten/core';

import type { LiveSourcesData, SettingsProject } from '../types.ts';
import { connectionsData } from './connectionsData.ts';
import { projectSources } from './projectSources.ts';

export async function liveSourcesData(
  context: WorkspaceContext,
  project: SettingsProject,
): Promise<LiveSourcesData> {
  const [flags, connections] = await Promise.all([
    projectSources(context, project),
    connectionsData(context, project.id),
  ]);
  return { ...flags, connections };
}
