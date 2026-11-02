import 'server-only';

import { serverRedis } from './serverRedis.ts';

export async function reserveRateLimit(
  key: string,
  max: number,
  windowSeconds: number,
): Promise<boolean> {
  const replies = await serverRedis()
    .multi()
    .incr(key)
    .expire(key, windowSeconds, 'NX')
    .exec();
  return Number(replies?.[0]?.[1]) <= max;
}
