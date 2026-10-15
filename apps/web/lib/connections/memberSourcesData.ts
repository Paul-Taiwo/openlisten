import 'server-only';

import type { WorkspaceContext } from '@openlisten/core';

import type { MemberSourcesData, SettingsProject } from '../types.ts';
import { projectSources } from './projectSources.ts';
import { settingsStatus } from './settingsStatus.ts';

export async function memberSourcesData(
  context: WorkspaceContext,
  project: SettingsProject,
): Promise<MemberSourcesData> {
  const [flags, status] = await Promise.all([
    projectSources(context, project),
    settingsStatus(context),
  ]);
  return { ...flags, status };
}
