import { DEV_APP_URL, SIGN_IN_PATH } from './constants.ts';

export function appSignInUrl(): string {
  return new URL(SIGN_IN_PATH, process.env.APP_URL ?? DEV_APP_URL).href;
}
