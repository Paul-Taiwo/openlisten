import { SETTINGS_PATH } from '../constants.ts';

export function abandonUrl(projectId: string, routeId: string): string {
  const params = new URLSearchParams({ project: projectId, route: routeId });
  return `${SETTINGS_PATH}/route/abandon?${params.toString()}`;
}
