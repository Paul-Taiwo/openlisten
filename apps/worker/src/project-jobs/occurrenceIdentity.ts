import type { ProjectJobKind } from '@openlisten/core';

export function occurrenceIdentity(
  kind: ProjectJobKind,
  projectId: string,
): string {
  return `${kind}:${projectId}`;
}
