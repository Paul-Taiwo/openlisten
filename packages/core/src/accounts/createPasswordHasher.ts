import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

import {
  PASSWORD_HASH_BYTES,
  PASSWORD_HASH_CONCURRENCY,
  PASSWORD_HASH_QUEUE_MAX,
  PASSWORD_HASH_VERSION,
  PASSWORD_MAX_LENGTH,
  PASSWORD_SALT_BYTES,
  PASSWORD_SCRYPT_MAXMEM,
  PASSWORD_SCRYPT_N,
  PASSWORD_SCRYPT_P,
  PASSWORD_SCRYPT_R,
} from '../constants.ts';
import { accountHashSchema } from '../schemas.ts';
import type { PasswordHasher, PasswordParameters } from '../types.ts';

let active = 0;
const waiting: (() => void)[] = [];

async function derive(
  password: string,
  salt: Buffer,
  parameters: PasswordParameters,
): Promise<Buffer> {
  if (active < PASSWORD_HASH_CONCURRENCY) active += 1;
  else {
    if (waiting.length >= PASSWORD_HASH_QUEUE_MAX)
      throw new Error('Password verification is busy');
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(
        password,
        salt,
        PASSWORD_HASH_BYTES,
        { ...parameters, maxmem: PASSWORD_SCRYPT_MAXMEM },
        (error, value) => {
          if (error === null) resolve(value);
          else reject(error);
        },
      );
    });
  } finally {
    const next = waiting.shift();
    if (next === undefined) active -= 1;
    else next();
  }
}

export function createPasswordHasher(cost = PASSWORD_SCRYPT_N): PasswordHasher {
  return {
    async hash(password: string) {
      if (password.length > PASSWORD_MAX_LENGTH)
        throw new Error('Password exceeds the supported length');
      const salt = randomBytes(PASSWORD_SALT_BYTES);
      const parameters = {
        N: cost,
        r: PASSWORD_SCRYPT_R,
        p: PASSWORD_SCRYPT_P,
      };
      const result = await derive(password, salt, parameters);
      return [
        'scrypt',
        PASSWORD_HASH_VERSION,
        parameters.N,
        parameters.r,
        parameters.p,
        salt.toString('base64url'),
        result.toString('base64url'),
      ].join('$');
    },
    async verify(password: string, encoded: string) {
      if (password.length > PASSWORD_MAX_LENGTH) return false;
      const parsed = accountHashSchema.safeParse(encoded);
      if (!parsed.success) return false;
      const { N, r, p, salt, hash } = parsed.data;
      const actual = await derive(password, Buffer.from(salt, 'base64url'), {
        N,
        r,
        p,
      });
      return timingSafeEqual(Buffer.from(hash, 'base64url'), actual);
    },
  };
}
