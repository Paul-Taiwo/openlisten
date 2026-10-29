import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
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
const REAP_MS = 2000;
const REAP_POLL_MS = 50;
const FAKE_GROUP = 2 ** 30;
const FAKE_LIMIT_MS = 200;
const ZOMBIE_GROUP = `$| = 1; my $group = $$; pipe(my $read, my $write) or die; my $keeper = fork() // die; if ($keeper == 0) { close $read; setpgrp(0, 0) or die; my $member = fork() // die; if ($member == 0) { setpgrp(0, $group) or die; print $write "joined\\n"; exit 0; } close $write; sleep 30; exit 0; } print "own=$keeper\\n"; close $write; my $joined = <$read>; die "no member\\n" unless defined $joined && $joined eq "joined\\n"; my $eof = <$read>; print "zombie-ready\\n"; exit 0;`;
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
const OWN_MARKER = /^own=(\d+)$/gm;
const GUARD = fileURLToPath(
  new URL('./fakes/denyRepositoryEnv.ts', import.meta.url),
);

interface GroupOps {
  signal: (pid: number) => 'sent' | 'gone' | 'denied';
  members: (pid: number, timeoutMs: number) => string[];
}

function signalGroup(pid: number): 'sent' | 'gone' | 'denied' {
  try {
    process.kill(-pid, 'SIGKILL');
    return 'sent';
  } catch (error) {
    const code = errorCodeSchema.safeParse(error).data?.code;
    if (code === 'ESRCH') return 'gone';
    if (code === 'EPERM') return 'denied';
    throw error;
  }
}

function groupStates(pid: number, timeoutMs: number) {
  return execFileSync('ps', ['-A', '-o', 'pgid=,stat='], {
    encoding: 'utf8',
    timeout: timeoutMs,
  })
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([group]) => group === String(pid))
    .map(([, stat]) => stat ?? '');
}

const realOps: GroupOps = { signal: signalGroup, members: groupStates };

async function reapGroup(pid: number, ops = realOps, limitMs = REAP_MS) {
  const deadline = Date.now() + limitMs;
  while (ops.signal(pid) !== 'gone') {
    const states = ops.members(pid, Math.max(1, deadline - Date.now()));
    if (states.length > 0 && states.every((stat) => stat.startsWith('Z')))
      return;
    if (Date.now() > deadline)
      throw new Error(`Process group ${String(pid)} is still running`);
    await delay(REAP_POLL_MS);
  }
}

async function reapOwned() {
  await Promise.all(
    [...owned].map(async (pid) => {
      await reapGroup(pid);
      owned.delete(pid);
    }),
  );
}

function liveProcess(pid: number) {
  const { stdout, error } = spawnSync(
    'ps',
    ['-o', 'stat=', '-p', String(pid)],
    {
      encoding: 'utf8',
      timeout: REAP_MS,
    },
  );
  if (error !== undefined) throw error;
  const stat = stdout.trim();
  return stat !== '' && !stat.startsWith('Z');
}

function run(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs = CHILD_TIMEOUT_MS,
  ops = realOps,
) {
  const child = spawn(command, args, { cwd, env, detached: true });
  let output = '';
  const collect = (chunk: Buffer) => {
    output += chunk.toString();
    for (const [, adopted] of output.matchAll(OWN_MARKER))
      owned.add(Number(adopted));
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const { pid } = child;
  if (pid !== undefined) owned.add(pid);
  return new Promise<{ code: number | null; output: string }>((done, fail) => {
    let settled = false;
    const killer = setTimeout(() => {
      if (pid !== undefined) reapGroup(pid, ops).catch(fail);
    }, timeoutMs);
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(killer);
      if (pid === undefined) {
        done({ code, output });
        return;
      }
      reapGroup(pid, ops).then(() => {
        owned.delete(pid);
        done({ code, output });
      }, fail);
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

afterEach(reapOwned);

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
    await expect.poll(() => liveProcess(held)).toBe(false);
    const missing = await run('openlisten-no-such-command', [], dir, {
      PATH: process.env.PATH,
    });
    expect(missing.code).toBeNull();
    expect(missing.output).toContain('ENOENT');
  });

  it.each([
    {
      name: 'ignores SIGTERM',
      descendant: `process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)`,
      parentMs: HOLD_MS * 2,
    },
    {
      name: 'outlives a parent that exits first',
      descendant: 'setInterval(() => {}, 1000)',
      parentMs: 0,
    },
  ])('kills a descendant that $name', async ({ descendant, parentMs }) => {
    const parent = `const { spawn } = require('node:child_process'); const held = spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], { stdio: 'ignore' }); console.log('held=' + held.pid); setTimeout(() => process.exit(0), ${String(parentMs)});`;
    const { code, output } = await run(
      process.execPath,
      ['-e', parent],
      dir,
      { PATH: process.env.PATH },
      HOLD_MS,
    );
    const held = Number(/held=(\d+)/.exec(output)?.[1]);
    expect(held).toBeGreaterThan(0);
    expect(code).toBe(parentMs === 0 ? 0 : null);
    await expect.poll(() => liveProcess(held)).toBe(false);
  });

  it('settles when only a zombie is left in the group', async () => {
    const { code, output } = await run('perl', ['-e', ZOMBIE_GROUP], dir, {});
    expect(output).toContain('zombie-ready');
    expect(code).toBe(0);
  });

  it('rejects and still cleans an escaped keeper when inspection fails', async () => {
    const before = new Set(owned);
    await expect(
      run('perl', ['-e', ZOMBIE_GROUP], dir, {}, CHILD_TIMEOUT_MS, {
        signal: signalGroup,
        members: () => {
          throw new Error('invented ps failure');
        },
      }),
    ).rejects.toThrow('invented ps failure');
    const adopted = [...owned].filter((pid) => !before.has(pid));
    expect(adopted).toHaveLength(2);
    await reapOwned();
    for (const pid of adopted)
      await expect.poll(() => liveProcess(pid)).toBe(false);
  });

  it.each([
    { name: 'a gone group', signal: 'gone', states: [], settles: true },
    {
      name: 'a zombie-only group',
      signal: 'denied',
      states: ['Z'],
      settles: true,
    },
    {
      name: 'a denied live group',
      signal: 'denied',
      states: ['Z', 'S'],
      settles: false,
    },
    {
      name: 'a denied group it cannot see',
      signal: 'denied',
      states: [],
      settles: false,
    },
    {
      name: 'a signalled group that stays live',
      signal: 'sent',
      states: ['R'],
      settles: false,
    },
  ] as const)(
    'reaping $name settles: $settles',
    async ({ signal, states, settles }) => {
      const reaped = reapGroup(
        FAKE_GROUP,
        { signal: () => signal, members: () => [...states] },
        FAKE_LIMIT_MS,
      );
      if (settles) await expect(reaped).resolves.toBeUndefined();
      else await expect(reaped).rejects.toThrow('still running');
    },
  );

  it('rejects when inspection outlives the cleanup deadline', async () => {
    await expect(
      reapGroup(
        FAKE_GROUP,
        {
          signal: () => 'denied',
          members: (pid, timeoutMs) => {
            execFileSync('sleep', ['5'], { timeout: timeoutMs });
            return [String(pid)];
          },
        },
        FAKE_LIMIT_MS,
      ),
    ).rejects.toThrow('ETIMEDOUT');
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
    expect(JSON.stringify(loaded)).not.toContain('invented-retired-key');
    expect(JSON.stringify(loaded.config)).not.toContain('invented-product-key');
  });
});
