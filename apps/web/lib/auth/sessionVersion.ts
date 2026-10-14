import 'server-only';

import { SESSION_VERSION_KEY } from '../constants.ts';
import { sessionVersionSchema } from '../schemas.ts';
import { serverRedis } from '../server/serverRedis.ts';

export async function sessionVersion(): Promise<number> {
  const stored = await serverRedis().get(SESSION_VERSION_KEY);
  if (stored === null) return 0;
  return sessionVersionSchema.parse(stored);
}
