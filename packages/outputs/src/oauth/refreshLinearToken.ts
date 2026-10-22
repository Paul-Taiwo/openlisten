import { LINEAR_OAUTH_SCOPES, LINEAR_OAUTH_TOKEN_URL } from '../constants.ts';
import { linearOAuthResponseSchema } from '../schemas.ts';
import type { LinearGrant, LinearRefresh, OutputOptions } from '../types.ts';
import { oauthFailure } from './oauthFailure.ts';
import { postOAuthForm } from './postOAuthForm.ts';

export async function refreshLinearToken(
  refresh: LinearRefresh,
  options: OutputOptions,
): Promise<LinearGrant> {
  const { status, body } = await postOAuthForm(
    LINEAR_OAUTH_TOKEN_URL,
    {
      grant_type: 'refresh_token',
      refresh_token: refresh.refreshToken,
      client_id: refresh.clientId,
      client_secret: refresh.clientSecret,
    },
    null,
    options,
  );
  if (status !== 200) throw oauthFailure(body);
  const parsed = linearOAuthResponseSchema.safeParse(body);
  if (!parsed.success)
    throw new Error('Linear returned an unexpected refresh response');
  const scopes = parsed.data.scope;
  if (!LINEAR_OAUTH_SCOPES.every((needed) => scopes.includes(needed)))
    throw new Error('Linear refreshed fewer scopes than granted');
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token,
    expiresInSeconds: parsed.data.expires_in,
    scopes,
  };
}
