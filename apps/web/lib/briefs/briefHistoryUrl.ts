import { BRIEFS_PATH } from '../constants.ts';

export function briefHistoryUrl(projectId: string, date: string): string {
  return `${BRIEFS_PATH}?${new URLSearchParams({ date, project: projectId }).toString()}`;
}
