import type { OAuthRejection } from '../types.ts';

export function oauthRejection(
  error: string,
  client: readonly string[],
  grant: readonly string[],
): OAuthRejection | null {
  if (client.includes(error)) return 'client';
  return grant.includes(error) ? 'grant' : null;
}
