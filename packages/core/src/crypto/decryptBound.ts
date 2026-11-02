import { createDecipheriv } from 'node:crypto';

import { ENCRYPTION_ALGORITHM, ENCRYPTION_TAG_BYTES } from '../constants.ts';
import { boundSecretSchema } from '../schemas.ts';

export function decryptBound(
  ciphertext: string,
  key: string,
  context: string,
): string {
  const [, iv, tag, data] = boundSecretSchema.parse(ciphertext.split('.'));
  const decipher = createDecipheriv(
    ENCRYPTION_ALGORITHM,
    Buffer.from(key, 'base64'),
    Buffer.from(iv, 'base64'),
    { authTagLength: ENCRYPTION_TAG_BYTES },
  );
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
