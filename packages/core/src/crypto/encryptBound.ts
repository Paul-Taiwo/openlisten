import { createCipheriv, randomBytes } from 'node:crypto';

import {
  BOUND_SECRET_VERSION,
  ENCRYPTION_ALGORITHM,
  ENCRYPTION_IV_BYTES,
  ENCRYPTION_TAG_BYTES,
} from '../constants.ts';

export function encryptBound(
  plaintext: string,
  key: string,
  context: string,
): string {
  const iv = randomBytes(ENCRYPTION_IV_BYTES);
  const cipher = createCipheriv(
    ENCRYPTION_ALGORITHM,
    Buffer.from(key, 'base64'),
    iv,
    { authTagLength: ENCRYPTION_TAG_BYTES },
  );
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const data = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  return [
    BOUND_SECRET_VERSION,
    ...[iv, cipher.getAuthTag(), data].map((part) => part.toString('base64')),
  ].join('.');
}
