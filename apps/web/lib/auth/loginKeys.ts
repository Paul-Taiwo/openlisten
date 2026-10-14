import { LOGIN_ATTEMPTS_KEY } from '../constants.ts';

export function loginKeys(address: string | null): string[] {
  return address === null
    ? [LOGIN_ATTEMPTS_KEY]
    : [LOGIN_ATTEMPTS_KEY, `${LOGIN_ATTEMPTS_KEY}:${address}`];
}
