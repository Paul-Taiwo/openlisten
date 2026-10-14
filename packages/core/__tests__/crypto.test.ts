import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config/loadConfig.ts';
import { decryptSecret } from '../src/crypto/decryptSecret.ts';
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
