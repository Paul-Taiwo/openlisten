import { jwtVerify } from 'jose';

import { SESSION_ALGORITHM } from '../constants.ts';
import { sessionCookieSchema, sessionPayloadSchema } from '../schemas.ts';
import type { SessionPayload } from '../types.ts';
import { sessionKey } from './sessionKey.ts';

export async function sessionPayload(
  cookie: unknown,
  secret: string,
): Promise<SessionPayload | null> {
  const parsed = sessionCookieSchema.safeParse(cookie);
  if (!parsed.success) return null;
  return jwtVerify(parsed.data.value, sessionKey(secret), {
    algorithms: [SESSION_ALGORITHM],
  }).then(
    ({ payload }) => {
      const session = sessionPayloadSchema.safeParse(payload);
      return session.success ? session.data : null;
    },
    () => null,
  );
}
