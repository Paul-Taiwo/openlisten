import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadInfraEnv } from '../src/config/loadInfraEnv.ts';

const DATABASE_URL = 'postgres://openlisten:invented@127.0.0.1:1/none';
const REDIS_URL = 'redis://127.0.0.1:1';
let dir: string;
let file: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'openlisten-infra-'));
  file = join(dir, 'infra.env');
  await writeFile(
    file,
    [
      `DATABASE_URL=${DATABASE_URL}`,
      `REDIS_URL=${REDIS_URL}`,
      'LOG_LEVEL=warn',
      'GITHUB_TOKEN=invented-product-key',
      'SETUP_SECRET=invented-setup-secret',
    ].join('\n'),
  );
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('loadInfraEnv', () => {
  it('fills only missing infrastructure keys, never product or startup keys', async () => {
    const env: NodeJS.ProcessEnv = { LOG_LEVEL: 'error' };
    expect(await loadInfraEnv(file, env)).toMatchObject({ status: 'ok' });
    expect(env).toMatchObject({ DATABASE_URL, REDIS_URL, LOG_LEVEL: 'error' });
    expect(env).not.toHaveProperty('GITHUB_TOKEN');
    expect(env).not.toHaveProperty('SETUP_SECRET');
  });

  it('keeps an exported blank value, which then fails validation', async () => {
    const env: NodeJS.ProcessEnv = { DATABASE_URL: '' };
    const result = await loadInfraEnv(file, env);
    expect(result.status).toBe('refused');
    expect(JSON.stringify(result)).toContain('DATABASE_URL');
    expect(env).toEqual({ DATABASE_URL: '' });
  });

  it('resolves a relative path against the directory the command was typed in', async () => {
    const env: NodeJS.ProcessEnv = { INIT_CWD: dir };
    expect(await loadInfraEnv('infra.env', env)).toMatchObject({
      status: 'ok',
    });
    expect(env.DATABASE_URL).toBe(DATABASE_URL);
  });

  it('works from exported values alone when the file is missing, and refuses an unreadable one', async () => {
    const env: NodeJS.ProcessEnv = { DATABASE_URL, REDIS_URL };
    expect(await loadInfraEnv(join(dir, 'absent.env'), env)).toMatchObject({
      status: 'ok',
    });
    expect(await loadInfraEnv(dir, {})).toEqual({
      status: 'refused',
      reason: 'The env file could not be read (EISDIR)',
    });
  });
});
