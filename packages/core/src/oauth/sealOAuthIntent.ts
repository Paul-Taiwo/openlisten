import { encryptBound } from '../crypto/encryptBound.ts';
import { oauthIntentContext } from '../crypto/oauthIntentContext.ts';
import type { OAuthIntentPayload } from '../types.ts';

export function sealOAuthIntent(
  payload: OAuthIntentPayload,
  key: string,
  intentId: string,
  projectId: string,
): string {
  return encryptBound(
    JSON.stringify(payload),
    key,
    oauthIntentContext(intentId, projectId),
  );
}
