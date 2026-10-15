import { SETTINGS_PATH } from '../constants.ts';
import type { SettingsPageId } from '../types.ts';

export function settingsUrl(
  projectId: string | null,
  page: SettingsPageId,
  routeId?: string,
): string {
  const params = new URLSearchParams();
  if (projectId !== null) params.set('project', projectId);
  if (routeId !== undefined) params.set('route', routeId);
  if (page === 'keywords' || page === 'region' || page === 'route')
    return `${SETTINGS_PATH}/${page}?${params.toString()}`;
  if (page !== 'project') params.set('section', page);
  return `${SETTINGS_PATH}?${params.toString()}`;
}
