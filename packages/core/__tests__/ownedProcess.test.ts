import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
  OBSERVE_SURVIVORS_MS,
  liveProcess,
  owned,
  reapGroup,
  reapOwned,
  run,
  signalGroup,
  PROCESS_TEST_TIMEOUT_MS,
} from './process/ownedProcess.ts';

vi.setConfig({ testTimeout: PROCESS_TEST_TIMEOUT_MS });

const HOLD_MS = 1500;
const FAKE_GROUP = 2 ** 30;
const FAKE_LIMIT_MS = 200;
const LINGER_MS = 300;
const ZOMBIE_GROUP = `$| = 1; my $group = $$; pipe(my $read, my $write) or die; my $keeper = fork() // die; if ($keeper == 0) { close $read; setpgrp(0, 0) or die; my $member = fork() // die; if ($member == 0) { setpgrp(0, $group) or die; print $write "joined\\n"; exit 0; } close $write; sleep 30; exit 0; } print "own=$keeper\\n"; close $write; my $joined = <$read>; die "no member\\n" unless defined $joined && $joined eq "joined\\n"; my $eof = <$read>; print "zombie-ready\\n"; exit 0;`;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'openlisten-process-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

afterEach(reapOwned);

describe('owned process groups', () => {
  it('stops a held descendant when a child times out, and reports a spawn failure', async () => {
    const holder = `const { spawn } = require('node:child_process'); const held = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); console.log('held=' + held.pid); setInterval(() => {}, 1000);`;
    const { output } = await run(
      process.execPath,
      ['-e', holder],
      dir,
      { PATH: process.env.PATH },
      { timeoutMs: HOLD_MS },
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
      { timeoutMs: HOLD_MS },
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
      run(
        'perl',
        ['-e', ZOMBIE_GROUP],
        dir,
        {},
        {
          ops: {
            signal: signalGroup,
            members: () => {
              throw new Error('invented ps failure');
            },
          },
        },
      ),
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

  it('stops a long-running child once its output matches', async () => {
    const { code, output } = await run(
      process.execPath,
      ['-e', "console.log('listening'); setInterval(() => {}, 1000)"],
      dir,
      { PATH: process.env.PATH },
      { until: /listening/ },
    );
    expect(output).toContain('listening');
    expect(code).toBeNull();
  });

  it.each([
    { name: 'exits on its own', lingerMs: LINGER_MS, outcome: 'disappeared' },
    { name: 'stays live', lingerMs: OBSERVE_SURVIVORS_MS * 5, outcome: 'live' },
  ])(
    'observes a survivor that $name without signalling it, keeps the survivor count, then reaps it',
    async ({ lingerMs, outcome }) => {
      const parent = `const { spawn } = require('node:child_process'); const held = spawn(process.execPath, ['-e', 'setTimeout(() => {}, ${String(lingerMs)})'], { stdio: 'ignore' }); held.unref(); console.log('held=' + held.pid);`;
      const { code, output, survivors, observed } = await run(
        process.execPath,
        ['-e', parent],
        dir,
        { PATH: process.env.PATH },
        { observe: true },
      );
      const held = Number(/held=(\d+)/.exec(output)?.[1]);
      expect(code).toBe(0);
      expect(survivors).toBe(1);
      expect(observed).toMatchObject({
        status: 'captured',
        members: [{ pid: held, command: 'node', outcome }],
      });
      const [member] = observed?.members ?? [];
      expect(member?.elapsedMs).toBeLessThanOrEqual(
        OBSERVE_SURVIVORS_MS + HOLD_MS,
      );
      if (outcome === 'live')
        expect(member?.elapsedMs).toBeGreaterThanOrEqual(
          OBSERVE_SURVIVORS_MS / 2,
        );
      await expect.poll(() => liveProcess(held)).toBe(false);
    },
  );

  it('reports a failed survivor inspection and still reaps the group', async () => {
    const parent = `const { spawn } = require('node:child_process'); const held = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); held.unref(); console.log('held=' + held.pid);`;
    const { survivors, observed, output } = await run(
      process.execPath,
      ['-e', parent],
      dir,
      { PATH: process.env.PATH },
      {
        observe: true,
        inspect: () => {
          throw new Error('invented inspection failure');
        },
      },
    );
    const held = Number(/held=(\d+)/.exec(output)?.[1]);
    expect(survivors).toBe(1);
    expect(observed).toMatchObject({
      status: 'inspection-failed',
      members: [],
    });
    await expect.poll(() => liveProcess(held)).toBe(false);
  });

  it('reports no live member captured when the survivor is gone before the first snapshot, and still reaps', async () => {
    const parent = `const { spawn } = require('node:child_process'); const held = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); held.unref(); console.log('held=' + held.pid);`;
    const { survivors, observed, output } = await run(
      process.execPath,
      ['-e', parent],
      dir,
      { PATH: process.env.PATH },
      { observe: true, inspect: () => [] },
    );
    const held = Number(/held=(\d+)/.exec(output)?.[1]);
    expect(survivors).toBe(1);
    expect(observed).toMatchObject({ status: 'none-captured', members: [] });
    await expect.poll(() => liveProcess(held)).toBe(false);
  });
});
