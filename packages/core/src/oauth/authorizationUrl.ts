import { createHash } from 'node:crypto';

import { OAUTH_AUTHORIZE } from '../constants.ts';
import type { OAuthProvider } from '../types.ts';

export function authorizationUrl(
  provider: OAuthProvider,
  request: {
    clientId: string;
    redirectUri: string;
    state: string;
    verifier: string | null;
  },
): string {
  const { url, scope } = OAUTH_AUTHORIZE[provider];
  const target = new URL(url);
  target.search = new URLSearchParams({
    client_id: request.clientId,
    redirect_uri: request.redirectUri,
    response_type: 'code',
    scope,
    state: request.state,
    ...(request.verifier === null
      ? {}
      : {
          code_challenge: createHash('sha256')
            .update(request.verifier, 'ascii')
            .digest('base64url'),
          code_challenge_method: 'S256',
          actor: 'user',
        }),
  }).toString();
  return target.toString();
}
