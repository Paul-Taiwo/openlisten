import 'server-only';

import type { WorkspaceContext } from '@openlisten/core';

import type {
  LiveSourcesData,
  ReadyConfig,
  SettingsProject,
} from '../types.ts';
import { connectionsData } from './connectionsData.ts';
import { projectSources } from './projectSources.ts';

export async function liveSourcesData(
  context: WorkspaceContext,
  ready: ReadyConfig,
  project: SettingsProject,
): Promise<LiveSourcesData> {
  const [flags, connections] = await Promise.all([
    projectSources(ready, project),
    connectionsData(context, project.id),
  ]);
  return { ...flags, connections };
}
