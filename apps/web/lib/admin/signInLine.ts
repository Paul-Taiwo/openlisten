import { ACCOUNTS_COPY } from '../constants.ts';
import { formatDate } from '../format/formatDate.ts';
import type { AdminAccountDetail } from '../types.ts';

export function signInLine(account: AdminAccountDetail): string {
  if (account.signIn.status === 'unavailable') return ACCOUNTS_COPY.unavailable;
  if (account.signIn.status === 'clear') return ACCOUNTS_COPY.clear;
  return ACCOUNTS_COPY.limited(
    formatDate(account.signIn.until, 'UTC', {
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    }),
  );
}
