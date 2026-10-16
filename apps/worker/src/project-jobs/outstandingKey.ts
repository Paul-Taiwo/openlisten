import type { ProjectJobFamilyName } from '../types.ts';

export function outstandingKey(
  prefix: string,
  family: ProjectJobFamilyName,
  workspaceId: string,
): string {
  return `${prefix}:outstanding:${family}:${workspaceId}`;
}
