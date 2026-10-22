import {
  BOUND_SECRET_VERSION,
  OAUTH_APPLICATION_PURPOSE,
} from '../constants.ts';
import type { OAuthProvider } from '../types.ts';

export function oauthApplicationContext(
  provider: OAuthProvider,
  applicationId: string,
): string {
  return `${OAUTH_APPLICATION_PURPOSE}:${BOUND_SECRET_VERSION}:${provider}:${applicationId}`;
}
