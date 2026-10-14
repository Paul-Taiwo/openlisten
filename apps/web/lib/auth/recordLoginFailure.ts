import 'server-only';

import { LOGIN_WINDOW_SECONDS } from '../constants.ts';
import { serverRedis } from '../server/serverRedis.ts';
import { loginKeys } from './loginKeys.ts';

export async function recordLoginFailure(
  address: string | null,
): Promise<void> {
  const transaction = serverRedis().multi();
  for (const key of loginKeys(address)) {
    transaction.incr(key).expire(key, LOGIN_WINDOW_SECONDS, 'NX');
  }
  await transaction.exec();
}
