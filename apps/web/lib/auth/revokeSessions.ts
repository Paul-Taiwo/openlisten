import 'server-only';

import { SESSION_VERSION_KEY } from '../constants.ts';
import { serverRedis } from '../server/serverRedis.ts';

export async function revokeSessions(): Promise<void> {
  await serverRedis().incr(SESSION_VERSION_KEY);
}
