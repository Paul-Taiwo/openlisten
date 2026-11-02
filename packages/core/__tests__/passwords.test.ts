import { randomBytes, scrypt } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  PASSWORD_HASH_BYTES,
  PASSWORD_SALT_BYTES,
  PASSWORD_SCRYPT_MAXMEM,
  PASSWORD_HASH_CONCURRENCY,
  PASSWORD_HASH_QUEUE_MAX,
} from '../src/constants.ts';
import { createPasswordHasher } from '../src/accounts/createPasswordHasher.ts';

const passwords = createPasswordHasher();

describe('account passwords', () => {
  it.each([
    'scrypt$1$2147483648$8$1$salt$hash',
    'scrypt$2$65536$8$1$salt$hash',
    'not-a-hash',
  ])(
    'refuses unsupported or unbounded stored parameters: %s',
    async (encoded) => {
      expect(
        await passwords.verify('invented-password-for-tests', encoded),
      ).toBe(false);
    },
  );

  it.each([
    { N: 16384, r: 8, p: 1 },
    { N: 32768, r: 4, p: 2 },
  ])(
    'reads supported stored scrypt parameters rather than current writer defaults: %o',
    async (parameters) => {
      const password = 'invented-legacy-password';
      const salt = randomBytes(PASSWORD_SALT_BYTES);
      const hash = await new Promise<Buffer>((resolve, reject) => {
        scrypt(
          password,
          salt,
          PASSWORD_HASH_BYTES,
          { ...parameters, maxmem: PASSWORD_SCRYPT_MAXMEM },
          (err, result) => {
            if (err === null) resolve(result);
            else reject(err);
          },
        );
      });
      const encoded = [
        'scrypt',
        '1',
        parameters.N,
        parameters.r,
        parameters.p,
        salt.toString('base64url'),
        hash.toString('base64url'),
      ].join('$');
      expect(await passwords.verify(password, encoded)).toBe(true);
      expect(await passwords.verify('invented-wrong-password', encoded)).toBe(
        false,
      );
    },
  );

  it('bounds waiting password work instead of accepting an unlimited queue', async () => {
    const capacity = PASSWORD_HASH_CONCURRENCY + PASSWORD_HASH_QUEUE_MAX;
    const results = await Promise.allSettled(
      Array.from({ length: capacity + 1 }, () =>
        passwords.hash('invented-bounded-work'),
      ),
    );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(capacity);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
  }, 15000);

  it('verifies a password without storing it and uses a new salt each time', async () => {
    const password = 'invented-password-for-tests';
    const first = await passwords.hash(password);
    const second = await passwords.hash(password);
    expect(first).not.toContain(password);
    expect(first).not.toBe(second);
    expect(await passwords.verify(password, first)).toBe(true);
    expect(await passwords.verify('a different password', first)).toBe(false);
  });
});
