import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadBootstrapConfigFile } from '@openlisten/core';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  CHILD_TIMEOUT_MS,
  GUARDED_NODE_OPTIONS,
  REPOSITORY_ROOT,
  reapOwned,
  run,
  PROCESS_TEST_TIMEOUT_MS,
} from '../../../packages/core/__tests__/process/ownedProcess.ts';

vi.setConfig({ testTimeout: PROCESS_TEST_TIMEOUT_MS });

const workerDir = fileURLToPath(new URL('..', import.meta.url));
const INVALID_ARGS = 2;
const CHILD_SUITE = { timeout: CHILD_TIMEOUT_MS };
const PLACES: ('root' | 'package')[] = ['root', 'package'];
const password = randomBytes(12).toString('hex');
const unreachable = `postgres://openlisten:${password}@127.0.0.1:1/none`;
const redis = 'redis://127.0.0.1:1';
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'openlisten-migrate-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function envFile(name: string, lines: string[]) {
  const path = join(dir, name);
  await writeFile(path, `${lines.join('\n')}\n`);
  return path;
}

function migrate(
  where: 'root' | 'package',
  args: string[],
  exported: NodeJS.ProcessEnv = {},
) {
  return run(
    'pnpm',
    where === 'root' ? ['db:migrate', ...args] : ['migrate', ...args],
    where === 'root' ? REPOSITORY_ROOT : workerDir,
    {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_OPTIONS: GUARDED_NODE_OPTIONS,
      ...exported,
    },
  );
}

afterEach(reapOwned);

describe('migrateEnv test harness', CHILD_SUITE, () => {
  it('refuses to read the repository .env when the default path is used', async () => {
    const { code, output } = await migrate('root', []);
    expect(code).toBe(1);
    expect(output).toContain('EOPENLISTENENVGUARD');
    expect(output).not.toContain('Migrations failed');
  });
});

describe('pnpm db:migrate and pnpm migrate', CHILD_SUITE, () => {
  it.each(PLACES)(
    'loads the infrastructure from the named file from the %s, and reaches the database without printing its password',
    async (where) => {
      const file = await envFile(`valid-${where}`, [
        `DATABASE_URL=${unreachable}`,
        `REDIS_URL=${redis}`,
      ]);
      const { code, output } = await migrate(where, ['--infra-env', file]);
      expect(code).toBe(1);
      expect(output).toContain('Migrations failed');
      expect(output).not.toContain('is missing');
      expect(output).not.toContain(password);
    },
  );

  it('lets exported values win over the file, in both directions, including a blank one', async () => {
    const broken = await envFile('broken', [
      'DATABASE_URL=not a url',
      `REDIS_URL=${redis}`,
    ]);
    const valid = await envFile('valid', [
      `DATABASE_URL=${unreachable}`,
      `REDIS_URL=${redis}`,
    ]);
    const [exportedValid, exportedInvalid, exportedBlank] = await Promise.all([
      migrate('root', ['--infra-env', broken], { DATABASE_URL: unreachable }),
      migrate('root', ['--infra-env', valid], { DATABASE_URL: 'not a url' }),
      migrate('root', ['--infra-env', valid], { DATABASE_URL: '' }),
    ]);
    expect(exportedValid.output).toContain('Migrations failed');
    expect(exportedInvalid.output).toContain('DATABASE_URL is not a valid URL');
    expect(exportedBlank.output).not.toContain('Migrations failed');
    expect(exportedBlank.output).toContain('DATABASE_URL');
    for (const { code, output } of [
      exportedValid,
      exportedInvalid,
      exportedBlank,
    ]) {
      expect(code).toBe(1);
      expect(output).not.toContain(password);
    }
  });

  it('refuses when neither the file nor the environment has the settings, and when the file cannot be read', async () => {
    const [missing, unreadable] = await Promise.all([
      migrate('root', ['--infra-env', join(dir, 'absent')]),
      migrate('root', ['--infra-env', dir]),
    ]);
    expect(missing.code).toBe(1);
    expect(missing.output).toContain(
      'DATABASE_URL is missing, REDIS_URL is missing',
    );
    expect(unreadable.code).toBe(1);
    expect(unreadable.output).toContain('EISDIR');
    expect(unreadable.output).not.toContain('Migrations failed');
  });

  it('refuses unknown flags and positional arguments before loading anything', async () => {
    const results = await Promise.all([
      migrate('root', ['--bogus']),
      migrate('package', ['extra']),
    ]);
    for (const { code, output } of results) {
      expect(code).toBe(INVALID_ARGS);
      expect(output).not.toContain('Migrations failed');
    }
  });
});

describe('loadBootstrapConfigFile', () => {
  it('returns only infrastructure keys, never product keys from the file', async () => {
    const file = await envFile('mixed', [
      `DATABASE_URL=${unreachable}`,
      `REDIS_URL=${redis}`,
      'GITHUB_TOKEN=invented-product-key',
      'MCP_BEARER_TOKEN=invented-retired-key',
    ]);
    const loaded = await loadBootstrapConfigFile(file, {});
    if (loaded.status !== 'ok') throw new Error(loaded.status);
    expect(loaded.config).not.toHaveProperty('GITHUB_TOKEN');
    expect(JSON.stringify(loaded)).not.toContain('invented-retired-key');
    expect(JSON.stringify(loaded.config)).not.toContain('invented-product-key');
  });
});
