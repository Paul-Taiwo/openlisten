import {
  refusedBeforeDispatch,
  type LinearRefreshGrant,
  type LinearRefreshOutcome,
} from '@openlisten/core';

import { HTTP_TOO_MANY_REQUESTS } from '../constants.ts';
import { ProviderUnavailableError } from '../http/providerUnavailableError.ts';
import type { OutputOptions } from '../types.ts';
import { OAuthRejectedError } from './oauthRejectedError.ts';
import { refreshLinearToken } from './refreshLinearToken.ts';

export async function refreshLinearGrant(
  grant: LinearRefreshGrant,
  options: OutputOptions,
): Promise<LinearRefreshOutcome> {
  try {
    return { kind: 'granted', ...(await refreshLinearToken(grant, options)) };
  } catch (error) {
    if (error instanceof OAuthRejectedError)
      return {
        kind: error.reason === 'grant' ? 'grant-rejected' : 'client-rejected',
      };
    if (
      refusedBeforeDispatch(error) ||
      (error instanceof ProviderUnavailableError &&
        error.status === HTTP_TOO_MANY_REQUESTS)
    )
      return { kind: 'retry' };
    return { kind: 'uncertain' };
  }
}
