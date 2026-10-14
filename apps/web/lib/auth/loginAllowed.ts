import 'server-only';

import { LOGIN_GLOBAL_MAX_ATTEMPTS, LOGIN_MAX_ATTEMPTS } from '../constants.ts';
import { serverRedis } from '../server/serverRedis.ts';
import { loginKeys } from './loginKeys.ts';

export async function loginAllowed(address: string | null): Promise<boolean> {
  const counts = await serverRedis().mget(loginKeys(address));
  const [global, own] = counts.map((count) =>
    count === null ? 0 : Number(count),
  );
  if (global !== undefined && global >= LOGIN_GLOBAL_MAX_ATTEMPTS) return false;
  return own === undefined || own < LOGIN_MAX_ATTEMPTS;
}
