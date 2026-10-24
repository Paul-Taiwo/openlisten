import { randomBytes } from 'node:crypto';

import { ACCOUNT_TOKEN_BYTES } from '../constants.ts';

export function accountTokenValue(): string {
  return randomBytes(ACCOUNT_TOKEN_BYTES).toString('base64url');
}
