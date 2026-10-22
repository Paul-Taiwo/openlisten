import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { errorCodeSchema, loadBootstrapConfigFile } from '@openlisten/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const workerDir = fileURLToPath(new URL('..', import.meta.url));
const EGRESS_SETUP = fileURLToPath(
  new URL(
    '../../../packages/core/__tests__/egress/egressSetup.ts',
    import.meta.url,
  ),
);
const CHILD_TIMEOUT_MS = 30_000;
const HOLD_MS = 1500;
const INVALID_ARGS = 2;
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

const owned = new Set<number>();
const GUARD = fileURLToPath(
  new URL('./fakes/denyRepositoryEnv.ts', import.meta.url),
);

function stopGroup(pid: number) {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if (errorCodeSchema.safeParse(error).data?.code !== 'ESRCH') throw error;
  }
}

function run(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs = CHILD_TIMEOUT_MS,
) {
  const child = spawn(command, args, { cwd, env, detached: true });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const { pid } = child;
  if (pid !== undefined) owned.add(pid);
  const killer = setTimeout(() => {
    if (pid !== undefined) stopGroup(pid);
  }, timeoutMs);
  return new Promise<{ code: number | null; output: string }>((done) => {
    const finish = (code: number | null) => {
      clearTimeout(killer);
      if (pid !== undefined) {
        stopGroup(pid);
        owned.delete(pid);
      }
      done({ code, output });
    };
    child.once('error', (error) => {
      output += error.message;
      finish(null);
    });
    child.once('exit', finish);
  });
}

function migrate(
  where: 'root' | 'package',
  args: string[],
  exported: NodeJS.ProcessEnv = {},
) {
  return run(
    'pnpm',
    where === 'root' ? ['db:migrate', ...args] : ['migrate', ...args],
    where === 'root' ? root : workerDir,
    {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_OPTIONS: `--import ${EGRESS_SETUP} --import ${GUARD}`,
      ...exported,
    },
  );
}

afterEach(() => {
  for (const pid of owned) stopGroup(pid);
  owned.clear();
});

describe('migrateEnv test harness', () => {
  it('refuses to read the repository .env when the default path is used', async () => {
    const { code, output } = await migrate('root', []);
    expect(code).toBe(1);
    expect(output).toContain('EOPENLISTENENVGUARD');
    expect(output).not.toContain('Migrations failed');
  });

  it('stops a held descendant when a child times out, and reports a spawn failure', async () => {
    const holder = `const { spawn } = require('node:child_process'); const held = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); console.log('held=' + held.pid); setInterval(() => {}, 1000);`;
    const { output } = await run(
      process.execPath,
      ['-e', holder],
      dir,
      { PATH: process.env.PATH },
      HOLD_MS,
    );
    const held = Number(/held=(\d+)/.exec(output)?.[1]);
    expect(held).toBeGreaterThan(0);
    await expect
      .poll(() => {
        try {
          process.kill(held, 0);
          return 'alive';
        } catch {
          return 'gone';
        }
      })
      .toBe('gone');
    const missing = await run('openlisten-no-such-command', [], dir, {
      PATH: process.env.PATH,
    });
    expect(missing.code).toBeNull();
    expect(missing.output).toContain('ENOENT');
  });
});

describe('pnpm db:migrate and pnpm migrate', () => {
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
    expect(loaded.retiredKeys).toEqual(['MCP_BEARER_TOKEN']);
    expect(JSON.stringify(loaded)).not.toContain('invented-retired-key');
    expect(JSON.stringify(loaded.config)).not.toContain('invented-product-key');
  });
});
