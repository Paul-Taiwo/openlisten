import {
  BOUND_SECRET_VERSION,
  DESTINATION_DETAILS_PURPOSE,
} from '../constants.ts';
import type { OAuthProvider } from '../types.ts';

export function destinationDetailsContext(
  workspaceId: string,
  projectId: string,
  provider: OAuthProvider,
  connectionId: string,
): string {
  return `${DESTINATION_DETAILS_PURPOSE}:${BOUND_SECRET_VERSION}:${workspaceId}:${projectId}:${provider}:${connectionId}`;
}
