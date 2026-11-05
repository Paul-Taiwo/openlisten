import { createPasswordHasher } from '../accounts/createPasswordHasher.ts';
import { PASSWORD_SCRYPT_MIN_N } from '../constants.ts';
import type { PasswordHasher } from '../types.ts';

export function testPasswordHasher(): PasswordHasher {
  return createPasswordHasher(PASSWORD_SCRYPT_MIN_N);
}
