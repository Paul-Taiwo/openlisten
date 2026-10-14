import 'server-only';

import {
  CONNECTION_TESTS_KEY,
  CONNECTION_TESTS_MAX,
  CONNECTION_TESTS_WINDOW_SECONDS,
} from '../constants.ts';
import { serverRedis } from '../server/serverRedis.ts';

export async function reserveConnectionTest(): Promise<boolean> {
  const replies = await serverRedis()
    .multi()
    .incr(CONNECTION_TESTS_KEY)
    .expire(CONNECTION_TESTS_KEY, CONNECTION_TESTS_WINDOW_SECONDS, 'NX')
    .exec();
  return Number(replies?.[0]?.[1]) <= CONNECTION_TESTS_MAX;
}
