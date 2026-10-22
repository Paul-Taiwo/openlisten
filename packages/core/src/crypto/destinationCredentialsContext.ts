import { BOUND_SECRET_VERSION } from '../constants.ts';

export function destinationCredentialsContext(
  purpose: string,
  workspaceId: string,
  projectId: string,
  connectionId: string,
  generation: number,
): string {
  return `${purpose}:${BOUND_SECRET_VERSION}:${workspaceId}:${projectId}:linear:${connectionId}:${String(generation)}`;
}
