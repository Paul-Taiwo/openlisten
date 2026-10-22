import { OAUTH_CLIENT_ERRORS, OAUTH_GRANT_ERRORS } from '../constants.ts';
import { oauthErrorSchema } from '../schemas.ts';
import { OAuthRejectedError } from './oauthRejectedError.ts';
import { oauthRejection } from './oauthRejection.ts';

export function oauthFailure(body: unknown): Error {
  const parsed = oauthErrorSchema.safeParse(body);
  const reason = parsed.success
    ? oauthRejection(parsed.data.error, OAUTH_CLIENT_ERRORS, OAUTH_GRANT_ERRORS)
    : null;
  return reason === null
    ? new Error('Provider returned an unknown error')
    : new OAuthRejectedError(reason);
}
