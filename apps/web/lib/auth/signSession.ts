import { SignJWT } from 'jose';

import {
  SESSION_ALGORITHM,
  SESSION_SUBJECT,
  SESSION_TTL_SECONDS,
} from '../constants.ts';
import { sessionKey } from './sessionKey.ts';

export function signSession(secret: string, version: number): Promise<string> {
  return new SignJWT({ ver: version })
    .setProtectedHeader({ alg: SESSION_ALGORITHM })
    .setSubject(SESSION_SUBJECT)
    .setIssuedAt()
    .setExpirationTime(`${String(SESSION_TTL_SECONDS)}s`)
    .sign(sessionKey(secret));
}
