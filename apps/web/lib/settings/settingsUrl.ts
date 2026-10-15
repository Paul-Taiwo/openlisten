import { SETTINGS_PATH } from '../constants.ts';
import type { SettingsPageId } from '../types.ts';

export function settingsUrl(projectId: string, page: SettingsPageId): string {
  const params = new URLSearchParams({ project: projectId });
  const path = page === 'project' ? SETTINGS_PATH : `${SETTINGS_PATH}/${page}`;
  return `${path}?${params.toString()}`;
}
