import { BRIEFS_PATH } from '../constants.ts';

export function briefPermalink(projectId: string, date: string): string {
  return `${BRIEFS_PATH}/${encodeURIComponent(date)}?${new URLSearchParams({ project: projectId }).toString()}`;
}
