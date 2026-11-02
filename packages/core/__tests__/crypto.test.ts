import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config/loadConfig.ts';
import { decryptBound } from '../src/crypto/decryptBound.ts';
import { decryptSecret } from '../src/crypto/decryptSecret.ts';
import { encryptBound } from '../src/crypto/encryptBound.ts';
import { encryptSecret } from '../src/crypto/encryptSecret.ts';

const key = randomBytes(32).toString('base64');
const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
};

describe('secret encryption', () => {
  it('round-trips without leaving the plaintext in the stored value', () => {
    const stored = encryptSecret('https://hooks.slack.com/fake', key);
    expect(stored).not.toContain('hooks.slack.com');
    expect(decryptSecret(stored, key)).toBe('https://hooks.slack.com/fake');
  });

  it('uses a fresh IV so equal secrets differ when stored', () => {
    expect(encryptSecret('same', key)).not.toBe(encryptSecret('same', key));
  });

  it('refuses a wrong key or a tampered value', () => {
    const stored = encryptSecret('secret', key);
    expect(() =>
      decryptSecret(stored, randomBytes(32).toString('base64')),
    ).toThrow();
    const parts = stored.split('.');
    parts[3] = Buffer.from('tampered').toString('base64');
    expect(() => decryptSecret(parts.join('.'), key)).toThrow();
    expect(() => decryptSecret('plain-text', key)).toThrow();
  });

  it('refuses a truncated authentication tag', () => {
    const parts = encryptSecret('stored secret', key).split('.');
    parts[2] = Buffer.from(parts[2] ?? '', 'base64')
      .subarray(0, 4)
      .toString('base64');
    expect(() => decryptSecret(parts.join('.'), key)).toThrow();
  });
});

describe('bound encryption', () => {
  const context = 'openlisten:settings:v2:instance';

  it('round-trips only under the exact context it was sealed with', () => {
    const stored = encryptBound('{"X_BEARER_TOKEN":"t"}', key, context);
    expect(stored.startsWith('v2.')).toBe(true);
    expect(decryptBound(stored, key, context)).toBe('{"X_BEARER_TOKEN":"t"}');
    expect(() =>
      decryptBound(stored, key, 'openlisten:route:v2:instance'),
    ).toThrow();
    expect(() =>
      decryptBound(stored, key, 'openlisten:settings:v2:other'),
    ).toThrow();
  });

  it('refuses a changed prefix, tag or payload', () => {
    const parts = encryptBound('secret', key, context).split('.');
    const swap = (index: number, value: string) =>
      parts.map((part, at) => (at === index ? value : part)).join('.');
    expect(() => decryptBound(swap(0, 'v1'), key, context)).toThrow();
    expect(() => decryptBound(swap(0, 'v3'), key, context)).toThrow();
    expect(() =>
      decryptBound(swap(2, randomBytes(16).toString('base64')), key, context),
    ).toThrow();
    expect(() =>
      decryptBound(
        swap(3, Buffer.from('other').toString('base64')),
        key,
        context,
      ),
    ).toThrow();
  });

  it('never opens an unbound value', () => {
    expect(() =>
      decryptBound(encryptSecret('secret', key), key, context),
    ).toThrow();
  });
});

describe('ENCRYPTION_KEY config', () => {
  it('accepts 32 base64 bytes and treats blank as unset', () => {
    expect(loadConfig({ ...base, ENCRYPTION_KEY: key }).ENCRYPTION_KEY).toBe(
      key,
    );
    expect(
      loadConfig({ ...base, ENCRYPTION_KEY: '' }).ENCRYPTION_KEY,
    ).toBeUndefined();
  });

  it('rejects a short key without echoing it', () => {
    const short = randomBytes(16).toString('base64');
    expect(() => loadConfig({ ...base, ENCRYPTION_KEY: short })).toThrow(
      /ENCRYPTION_KEY/,
    );
    expect(() => loadConfig({ ...base, ENCRYPTION_KEY: short })).not.toThrow(
      short,
    );
  });
});
