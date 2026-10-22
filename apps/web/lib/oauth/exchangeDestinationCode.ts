import {
  refusedBeforeDispatch,
  type ConnectClaim,
  type ConnectExchangeResult,
} from '@openlisten/core';
import {
  exchangeDiscordCode,
  exchangeLinearCode,
  exchangeSlackCode,
  OAuthRejectedError,
  type OutputOptions,
} from '@openlisten/outputs';

import { MILLISECONDS_PER_SECOND } from '../constants.ts';

export async function exchangeDestinationCode(
  claim: ConnectClaim,
  code: string,
  options: OutputOptions,
): Promise<ConnectExchangeResult> {
  const exchange = {
    clientId: claim.clientId,
    clientSecret: claim.clientSecret,
    code,
    redirectUri: claim.redirectUri,
  };
  try {
    if (claim.provider === 'slack')
      return {
        kind: 'staged',
        staged: {
          provider: 'slack',
          ...(await exchangeSlackCode(exchange, options)),
        },
      };
    if (claim.provider === 'discord')
      return {
        kind: 'staged',
        staged: {
          provider: 'discord',
          ...(await exchangeDiscordCode(exchange, options)),
        },
      };
    if (claim.verifier === null) return { kind: 'rejected' };
    const started = options.now();
    const grant = await exchangeLinearCode(
      { ...exchange, codeVerifier: claim.verifier },
      options,
    );
    return {
      kind: 'staged',
      staged: {
        provider: 'linear',
        accessToken: grant.accessToken,
        refreshToken: grant.refreshToken,
        accessExpiresAt: new Date(
          started.getTime() + grant.expiresInSeconds * MILLISECONDS_PER_SECOND,
        ).toISOString(),
        scopes: grant.scopes,
        teams: null,
      },
    };
  } catch (error) {
    return error instanceof OAuthRejectedError || refusedBeforeDispatch(error)
      ? { kind: 'rejected' }
      : { kind: 'uncertain' };
  }
}
