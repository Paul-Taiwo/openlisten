import { BOUND_SECRET_VERSION, OAUTH_INTENT_PURPOSE } from '../constants.ts';

export function oauthIntentContext(
  intentId: string,
  projectId: string,
): string {
  return `${OAUTH_INTENT_PURPOSE}:${BOUND_SECRET_VERSION}:${intentId}:${projectId}`;
}
