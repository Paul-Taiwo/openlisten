import 'server-only';

import {
  ACCOUNT_EMAIL_MAX_LENGTH,
  ACCOUNT_TOKEN_LENGTH,
  ACCOUNT_SESSION_DAYS,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
} from '@openlisten/core';

import type { AccountFormRules } from '../types.ts';

export function accountFormRules(): AccountFormRules {
  return {
    passwordMin: PASSWORD_MIN_LENGTH,
    passwordMax: PASSWORD_MAX_LENGTH,
    emailMax: ACCOUNT_EMAIL_MAX_LENGTH,
    tokenLength: ACCOUNT_TOKEN_LENGTH,
    sessionDays: ACCOUNT_SESSION_DAYS,
  };
}
