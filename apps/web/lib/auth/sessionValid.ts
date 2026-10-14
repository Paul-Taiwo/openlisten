import { jwtVerify } from 'jose';

import { SESSION_ALGORITHM } from '../constants.ts';
import { sessionCookieSchema, sessionPayloadSchema } from '../schemas.ts';
import { sessionKey } from './sessionKey.ts';

export async function sessionValid(
  cookie: unknown,
  secret: string,
): Promise<boolean> {
  const parsed = sessionCookieSchema.safeParse(cookie);
  if (!parsed.success) return false;
  const verified = await jwtVerify(parsed.data.value, sessionKey(secret), {
    algorithms: [SESSION_ALGORITHM],
  }).then(
    ({ payload }) => sessionPayloadSchema.safeParse(payload).success,
    () => false,
  );
  return verified;
}
