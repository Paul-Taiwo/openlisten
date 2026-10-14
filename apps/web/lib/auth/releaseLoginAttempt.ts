import 'server-only';

import { serverRedis } from '../server/serverRedis.ts';
import { loginKeys } from './loginKeys.ts';

export async function releaseLoginAttempt(
  address: string | null,
): Promise<void> {
  const transaction = serverRedis().multi();
  for (const key of loginKeys(address)) transaction.decr(key);
  await transaction.exec();
}
