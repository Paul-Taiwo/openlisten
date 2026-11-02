import { LINEAR_OAUTH_SCOPES, LINEAR_OAUTH_TOKEN_URL } from '../constants.ts';
import { linearOAuthResponseSchema } from '../schemas.ts';
import type {
  LinearCodeExchange,
  LinearGrant,
  OutputOptions,
} from '../types.ts';
import { oauthFailure } from './oauthFailure.ts';
import { postOAuthForm } from './postOAuthForm.ts';

export async function exchangeLinearCode(
  exchange: LinearCodeExchange,
  options: OutputOptions,
): Promise<LinearGrant> {
  const { status, body } = await postOAuthForm(
    LINEAR_OAUTH_TOKEN_URL,
    {
      grant_type: 'authorization_code',
      code: exchange.code,
      redirect_uri: exchange.redirectUri,
      client_id: exchange.clientId,
      client_secret: exchange.clientSecret,
      code_verifier: exchange.codeVerifier,
    },
    null,
    options,
  );
  if (status !== 200) throw oauthFailure(body);
  const parsed = linearOAuthResponseSchema.safeParse(body);
  if (!parsed.success)
    throw new Error('Linear returned an unexpected response');
  const scopes = parsed.data.scope;
  if (!LINEAR_OAUTH_SCOPES.every((needed) => scopes.includes(needed)))
    throw new Error('Linear granted fewer scopes than requested');
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token,
    expiresInSeconds: parsed.data.expires_in,
    scopes,
  };
}
