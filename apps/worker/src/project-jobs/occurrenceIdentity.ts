import type { OccurrenceKind } from '../types.ts';

export function occurrenceIdentity(
  kind: OccurrenceKind,
  projectId: string,
): string {
  return `${kind}:${projectId}`;
}
