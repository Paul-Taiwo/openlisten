import { createDecipheriv } from 'node:crypto';

import { ENCRYPTION_ALGORITHM, ENCRYPTION_TAG_BYTES } from '../constants.ts';
import { encryptedSecretSchema } from '../schemas.ts';

export function decryptSecret(ciphertext: string, key: string): string {
  const [, iv, tag, data] = encryptedSecretSchema.parse(ciphertext.split('.'));
  const decipher = createDecipheriv(
    ENCRYPTION_ALGORITHM,
    Buffer.from(key, 'base64'),
    Buffer.from(iv, 'base64'),
    { authTagLength: ENCRYPTION_TAG_BYTES },
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
