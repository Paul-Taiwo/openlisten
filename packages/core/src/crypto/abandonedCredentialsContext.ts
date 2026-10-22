import {
  BOUND_SECRET_VERSION,
  DESTINATION_ABANDONED_PURPOSE,
} from '../constants.ts';
import type { AbandonedEvidenceRole } from '../types.ts';

export function abandonedCredentialsContext(
  role: AbandonedEvidenceRole,
  workspaceId: string,
  projectId: string,
  connectionId: string,
  generation: number,
): string {
  return `${DESTINATION_ABANDONED_PURPOSE}:${BOUND_SECRET_VERSION}:${workspaceId}:${projectId}:linear:${connectionId}:${String(generation)}:${role}`;
}
