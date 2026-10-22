import {
  BOUND_SECRET_VERSION,
  PROVIDER_CLEANUP_PURPOSE,
} from '../constants.ts';
import type { OAuthProvider } from '../types.ts';

export function providerCleanupContext(
  provider: OAuthProvider,
  applicationId: string,
  cleanupId: string,
): string {
  return `${PROVIDER_CLEANUP_PURPOSE}:${BOUND_SECRET_VERSION}:${provider}:${applicationId}:${cleanupId}`;
}
