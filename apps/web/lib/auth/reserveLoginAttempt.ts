import 'server-only';

import {
  LOGIN_GLOBAL_MAX_ATTEMPTS,
  LOGIN_MAX_ATTEMPTS,
  LOGIN_WINDOW_SECONDS,
} from '../constants.ts';
import { serverRedis } from '../server/serverRedis.ts';
import { loginKeys } from './loginKeys.ts';
import { releaseLoginAttempt } from './releaseLoginAttempt.ts';

export async function reserveLoginAttempt(
  address: string | null,
): Promise<boolean> {
  const keys = loginKeys(address);
  const transaction = serverRedis().multi();
  for (const key of keys) {
    transaction.incr(key).expire(key, LOGIN_WINDOW_SECONDS, 'NX');
  }
  const replies = await transaction.exec();
  if (replies === null) return false;
  const [global, own] = replies
    .filter((reply, index) => index % 2 === 0)
    .map(([, count]) => Number(count));
  const allowed =
    global !== undefined &&
    global <= LOGIN_GLOBAL_MAX_ATTEMPTS &&
    (own === undefined || own <= LOGIN_MAX_ATTEMPTS);
  if (!allowed) await releaseLoginAttempt(address);
  return allowed;
}
