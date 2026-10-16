import 'server-only';

import type { WorkspaceContext } from '@openlisten/core';

import type {
  LiveSourcesData,
  ReadyConfig,
  SettingsProject,
} from '../../types.ts';
import { getConnections } from './getConnections.ts';
import { projectSources } from '../projectSources.ts';

export async function getLiveSources(
  context: WorkspaceContext,
  ready: ReadyConfig,
  project: SettingsProject,
): Promise<LiveSourcesData> {
  const [flags, connections] = await Promise.all([
    projectSources(ready, project),
    getConnections(context, project.id),
  ]);
  return { ...flags, connections };
}
