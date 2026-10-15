import { SETTINGS_PATH } from '../constants.ts';
import type { SettingsPageId } from '../types.ts';

export function settingsUrl(projectId: string, page: SettingsPageId): string {
  const params = new URLSearchParams({ project: projectId });
  if (page === 'keywords' || page === 'region')
    return `${SETTINGS_PATH}/${page}?${params.toString()}`;
  if (page !== 'project') params.set('tab', page);
  return `${SETTINGS_PATH}?${params.toString()}`;
}
