import { serverConfig } from '../server/serverConfig.ts';

export function ownerInviteUrl(token: string): string {
  const url = new URL('/invite', serverConfig().APP_URL);
  url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}
