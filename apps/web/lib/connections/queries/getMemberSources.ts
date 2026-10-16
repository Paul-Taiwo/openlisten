import 'server-only';

import type { WorkspaceContext } from '@openlisten/core';

import type {
  MemberSourcesData,
  ReadyConfig,
  SettingsProject,
} from '../../types.ts';
import { projectSources } from '../projectSources.ts';
import { settingsStatus } from '../settingsStatus.ts';

export async function getMemberSources(
  context: WorkspaceContext,
  ready: ReadyConfig,
  project: SettingsProject,
): Promise<MemberSourcesData> {
  const [flags, status] = await Promise.all([
    projectSources(ready, project),
    settingsStatus(context),
  ]);
  return { ...flags, status };
}
