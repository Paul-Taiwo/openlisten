import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { connect, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { inspect } from 'node:util';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { runMigrations, safeErrorDiagnostic } from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  GUARDED_NODE_OPTIONS,
  REPOSITORY_ROOT,
  liveProcess,
  owned,
  reapOwned,
  run,
  type SurvivorReport,
} from '../../../packages/core/__tests__/process/ownedProcess.ts';
import { devListener } from '../scripts/devListener.ts';
import type { TestDatabase } from '@openlisten/core';

const LAUNCH_TIMEOUT_MS = 30_000;
const READY_TIMEOUT_MS = 180_000;
const READY_DEADLINE_MS = 120_000;
const RUN_TIMEOUT_MS = 165_000;
const ATTEMPT_TIMEOUT_MS = 10_000;
const READY_POLL_MS = 500;
const DIAGNOSTIC_CHARS = 4000;
const BOUNDARY_OVERLAP = 20;
const FIXTURE_READY_MS = 1500;
const FIXTURE_RUN_MS = 20_000;
const FIXTURE_PROBE_MS = 200;
const INVALID_ARGS = 2;
const WEB = join(REPOSITORY_ROOT, 'apps/web');
const listening = z.object({ port: z.number() });
let dir: string;
let copy: string;
let scratch: TestDatabase;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'openlisten-dev-'));
  const root = join(REPOSITORY_ROOT, 'out', basename(dir));
  copy = join(root, 'apps/web');
  await mkdir(join(root, 'apps'), { recursive: true });
  await cp(WEB, copy, {
    recursive: true,
    filter: (source) =>
      !/[/\\](\.next|node_modules|\.env[^/\\]*)$/.test(source),
  });
  await symlink(join(WEB, 'node_modules'), join(copy, 'node_modules'));
  await symlink(
    join(REPOSITORY_ROOT, 'tsconfig.base.json'),
    join(root, 'tsconfig.base.json'),
  );
  scratch = await createTestDatabase();
  await runMigrations(scratch.url);
});

afterAll(async () => {
  await reapOwned();
  await scratch.drop();
  await rm(join(copy, '../..'), { recursive: true, force: true });
  await rm(dir, { recursive: true, force: true });
});

async function freePort() {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = listening.parse(server.address());
  await new Promise((done) => server.close(done));
  return port;
}

async function envFile(appUrl: string) {
  const path = join(dir, `${randomBytes(4).toString('hex')}.env`);
  await writeFile(
    path,
    [
      `DATABASE_URL=${scratch.url}`,
      `REDIS_URL=${process.env.REDIS_URL ?? ''}`,
      `QUEUE_PREFIX=dev-entry-${randomBytes(4).toString('hex')}`,
      `ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`,
      `APP_URL=${appUrl}`,
    ].join('\n'),
  );
  return path;
}

function launch(
  cwd: string,
  command: string,
  args: string[],
  timeoutMs = RUN_TIMEOUT_MS,
  onOutput?: (text: string) => void,
) {
  return run(
    command,
    args,
    cwd,
    {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'development',
      NODE_OPTIONS: GUARDED_NODE_OPTIONS,
    },
    { timeoutMs, onOutput, observe: true },
  );
}

function names(error: unknown) {
  const { name, code } = safeErrorDiagnostic(error);
  return `${name} ${code}`;
}

function redact(text: string) {
  return text
    .replace(
      /((?:setupCode|password|secret|token)"?\s*[:=]\s*"?)[^\s",}]+/giu,
      '$1[redacted]',
    )
    .replace(/(bearer\s+)\S+/giu, '$1[redacted]')
    .replace(/(\w+:\/\/[^:/\s]+:)[^@\s]+@/gu, '$1[redacted]@');
}

function start(
  cwd: string,
  command: string,
  args: string[],
  timeoutMs = RUN_TIMEOUT_MS,
) {
  let seen = '';
  const before = new Set(owned);
  const running = launch(cwd, command, args, timeoutMs, (text) => {
    seen += text;
  });
  const [launcher] = [...owned].filter((pid) => !before.has(pid));
  if (launcher === undefined)
    throw new Error('The launcher process is not owned');
  const phase = async <T>(name: string, step: () => Promise<T>) => {
    try {
      return await step();
    } catch (error) {
      const reaped = await reapOwned().then(
        () => 'reaped',
        (reapError: unknown) => names(reapError),
      );
      const exit = await running.then(
        ({ code }) => `exit ${String(code)}`,
        (runError: unknown) => names(runError),
      );
      throw new Error(
        `pnpm dev failed while ${name} (${names(error)}; owned processes ${reaped}; ${exit}). Child output, redacted:\n${redact(seen).slice(-DIAGNOSTIC_CHARS)}`,
      );
    }
  };
  return { running, launcher, phase };
}

function probeAddress(
  host: string,
  port: number,
  timeoutMs: number,
  open: (host: string, port: number) => Socket,
) {
  return new Promise<'listening' | 'refused' | 'timeout' | 'error'>((done) => {
    const socket = open(host, port);
    const timer = setTimeout(() => {
      finish('timeout');
    }, timeoutMs);
    function finish(outcome: 'listening' | 'refused' | 'timeout' | 'error') {
      clearTimeout(timer);
      socket.destroy();
      done(outcome);
    }
    socket.once('connect', () => {
      finish('listening');
    });
    socket.once('error', (error) => {
      finish(
        safeErrorDiagnostic(error).code === 'ECONNREFUSED'
          ? 'refused'
          : 'error',
      );
    });
  });
}

async function resolveWithin(
  timeoutMs: number,
  resolve: () => Promise<{ address: string }[]>,
) {
  let timer: NodeJS.Timeout | undefined;
  const expiry = new Promise<'timeout'>((done) => {
    timer = setTimeout(() => {
      done('timeout');
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      resolve().catch(() => 'error' as const),
      expiry,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function probePort(
  port: number,
  timeoutMs = ATTEMPT_TIMEOUT_MS,
  open = (host: string, port: number) => connect({ host, port }),
  resolve: () => Promise<{ address: string }[]> = () =>
    lookup('localhost', { all: true }),
) {
  const deadline = Date.now() + timeoutMs;
  const addresses = await resolveWithin(timeoutMs, resolve);
  if (addresses === 'timeout' || addresses === 'error') return addresses;
  if (addresses.length === 0) return 'error';
  const remaining = deadline - Date.now();
  if (remaining <= 0) return 'timeout';
  const outcomes = await Promise.all(
    addresses.map(({ address }) =>
      probeAddress(address, port, remaining, open),
    ),
  );
  if (outcomes.includes('listening')) return 'listening';
  if (outcomes.every((outcome) => outcome === 'refused')) return 'refused';
  return outcomes.includes('timeout') ? 'timeout' : 'error';
}

function survivorNote(report: SurvivorReport) {
  if (report.status === 'none-captured')
    return `no live member captured after count, ${String(report.elapsedMs)} ms`;
  if (report.status === 'inspection-failed')
    return `inspection failed after ${String(report.elapsedMs)} ms`;
  return report.members
    .map(
      ({ pid, ppid, pgid, state, command, outcome, elapsedMs }) =>
        `${command} pid ${String(pid)} ppid ${String(ppid)} pgid ${String(pgid)} ${state}: ${outcome === 'live' ? 'last seen live' : outcome} after ${String(elapsedMs)} ms`,
    )
    .join('; ');
}

function cleanupChecks(observed: {
  code: number | null;
  survivors: number;
  observations: SurvivorReport | null;
  output: string;
  launcher: number;
  port: number;
}): [string, () => unknown, unknown][] {
  return [
    ['exit code', () => observed.code, 0],
    [
      `survivors before reaping${observed.observations === null ? '' : ` [${survivorNote(observed.observations)}]`}`,
      () => observed.survivors,
      0,
    ],
    [
      'port in output',
      () => observed.output.includes(`localhost:${String(observed.port)}`),
      true,
    ],
    [
      'NODE_OPTIONS refusal in output',
      () => observed.output.includes('is not allowed in NODE_OPTIONS'),
      false,
    ],
    ['launcher alive', () => liveProcess(observed.launcher), false],
    ['listener after exit', () => probePort(observed.port), 'refused'],
  ];
}

async function runChecks(
  phase: ReturnType<typeof start>['phase'],
  checks: [string, () => unknown, unknown][],
) {
  for (const [label, measure, expected] of checks) {
    const actual = await phase(`measuring ${label}`, async () => {
      const measured: unknown = await measure();
      return measured;
    });
    await phase(`checking ${label} (observed ${String(actual)})`, () => {
      expect(actual).toBe(expected);
      return Promise.resolve();
    });
  }
}

async function firstPage(url: string, deadlineMs = READY_DEADLINE_MS) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    const page = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
    })
      .then(async (response) => ({
        status: response.status,
        body: await response.text(),
      }))
      .catch(() => null);
    if (page !== null) return page;
    await delay(READY_POLL_MS);
  }
  throw new Error(`No page within ${String(deadlineMs)} ms`);
}

describe('devListener', () => {
  it.each([
    ['http://localhost:3000', { host: 'localhost', port: '3000' }],
    ['http://127.0.0.1:4100/', { host: '127.0.0.1', port: '4100' }],
    ['http://[::1]:5100', { host: '::1', port: '5100' }],
  ])('listens where %s says', (appUrl, listener) => {
    expect(devListener(appUrl)).toEqual({ status: 'ok', ...listener });
  });

  it.each([
    'https://localhost:3000',
    'http://openlisten.example:3000',
    'http://user:secret@localhost:3000',
    'http://localhost:3000/app',
    'http://localhost:3000/?x=1',
    'http://localhost:3000/#x',
    'http://localhost',
  ])('refuses %s', (appUrl) => {
    expect(devListener(appUrl).status).toBe('refused');
  });
});

describe('pnpm dev', () => {
  it.each([
    { place: 'root', cwd: REPOSITORY_ROOT },
    { place: 'package', cwd: WEB },
  ])(
    'from the $place refuses an APP_URL it cannot serve and unknown flags, starting nothing',
    async ({ cwd }) => {
      const https = await envFile('https://localhost:3000');
      const [refused, flag] = await Promise.all([
        launch(cwd, 'pnpm', ['dev', '--infra-env', https]),
        launch(cwd, 'pnpm', ['dev', '--port', '3000']),
      ]);
      expect(refused.code).toBe(1);
      expect(refused.output).toContain('Local dev needs APP_URL');
      expect(flag.code).toBe(INVALID_ARGS);
      for (const { output } of [refused, flag]) {
        expect(output).toContain('Openlisten did not start');
        expect(output).not.toContain('Ready in');
      }
    },
    LAUNCH_TIMEOUT_MS,
  );

  it(
    'serves the app on the APP_URL port, and stops Next with it when only the launcher gets SIGTERM',
    async () => {
      const port = await freePort();
      const url = `http://localhost:${String(port)}/login`;
      const { running, launcher, phase } = start(copy, process.execPath, [
        'scripts/dev.ts',
        '--infra-env',
        await envFile(`http://localhost:${String(port)}`),
      ]);
      const page = await phase('waiting for the first page', () =>
        firstPage(url),
      );
      await phase('checking the first page', () => {
        expect(page.status).toBe(200);
        expect(page.body).toContain('Openlisten');
        return Promise.resolve();
      });
      process.kill(launcher, 'SIGTERM');
      const {
        code,
        output,
        survivors,
        observed: observations,
      } = await phase('stopping after SIGTERM', () => running);
      await runChecks(
        phase,
        cleanupChecks({
          code,
          survivors,
          observations,
          output,
          launcher,
          port,
        }),
      );
    },
    READY_TIMEOUT_MS,
  );

  it(
    'fails without touching a listener that already holds the port',
    async () => {
      const held: Server = createServer((request, response) =>
        response.end('held'),
      );
      await new Promise<void>((done) => held.listen(0, '127.0.0.1', done));
      const { port } = listening.parse(held.address());
      try {
        const { code, output } = await launch(
          copy,
          join(REPOSITORY_ROOT, 'node_modules/.bin/tsx'),
          [
            'scripts/dev.ts',
            '--infra-env',
            await envFile(`http://127.0.0.1:${String(port)}`),
          ],
        );
        expect(code).not.toBe(0);
        expect(output).toContain('EADDRINUSE');
        expect(
          await (await fetch(`http://127.0.0.1:${String(port)}`)).text(),
        ).toBe('held');
      } finally {
        await new Promise((done) => held.close(done));
      }
    },
    READY_TIMEOUT_MS,
  );

  it(
    'keeps redacted child output and reaps the child when no page ever comes',
    async () => {
      const secret = randomBytes(32).toString('base64url');
      const after = [
        '","msg":"starting slowly"}',
        `Authorization: Bearer ${secret}`,
        `postgres://user:${secret}@127.0.0.1/db`,
        '',
      ].join('\n');
      const printed = `{"setupCode":"${secret}${after}${'x'.repeat(DIAGNOSTIC_CHARS - BOUNDARY_OVERLAP - after.length)}\n`;
      const { launcher, phase } = start(
        dir,
        process.execPath,
        [
          '-e',
          `process.stdout.write(${JSON.stringify(printed)}); setInterval(() => undefined, 1000);`,
        ],
        FIXTURE_RUN_MS,
      );
      const port = await freePort();
      const failure = await phase('waiting for the first page', () =>
        firstPage(`http://127.0.0.1:${String(port)}/login`, FIXTURE_READY_MS),
      ).then(
        () => null,
        (error: unknown) => error,
      );
      const quoted = await phase('checking the first page', () =>
        Promise.reject(new Error(`expected ${secret} to be absent`)),
      ).then(
        () => null,
        (error: unknown) => error,
      );
      const shown = inspect([failure, quoted], {
        depth: 10,
        showHidden: true,
      });
      expect(shown).toContain('waiting for the first page');
      expect(shown).toContain('owned processes reaped');
      expect(shown).toContain('checking the first page (Error');
      expect(shown).toContain('starting slowly');
      expect(shown).toContain('Bearer [redacted]');
      expect(shown).toContain('user:[redacted]@');
      for (const part of [secret, secret.slice(-10), secret.slice(0, 10)])
        expect(shown).not.toContain(part);
      expect(liveProcess(launcher)).toBe(false);
    },
    LAUNCH_TIMEOUT_MS,
  );

  it(
    'names the failing cleanup check with a safe observation',
    async () => {
      const { running, launcher, phase } = start(
        dir,
        process.execPath,
        [
          '-e',
          "require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], { stdio: 'ignore' }).unref();",
        ],
        FIXTURE_RUN_MS,
      );
      const { code, output, survivors, observed } = await running;
      const failure = await runChecks(
        phase,
        cleanupChecks({
          code,
          survivors,
          observations: observed,
          output,
          launcher,
          port: await freePort(),
        }),
      ).then(
        () => null,
        (error: unknown) => error,
      );
      const shown = inspect(failure, { depth: 10, showHidden: true });
      expect(shown).toContain('checking survivors before reaping [node pid');
      expect(shown).toContain(': last seen live after');
      expect(shown).toContain('] (observed 1)');
      expect(shown).toContain('owned processes reaped');
      expect(liveProcess(launcher)).toBe(false);
    },
    LAUNCH_TIMEOUT_MS,
  );

  it('tells a refused, listening and timed-out port apart', async () => {
    const closed = await freePort();
    const held: Server = createServer();
    await new Promise<void>((done) => held.listen(0, 'localhost', done));
    const { port: open } = listening.parse(held.address());
    try {
      expect(await probePort(closed)).toBe('refused');
      expect(await probePort(open)).toBe('listening');
      expect(
        await probePort(closed, FIXTURE_PROBE_MS, () => new Socket()),
      ).toBe('timeout');
      let opened = 0;
      const counting = () => {
        opened += 1;
        return new Socket();
      };
      expect(
        await probePort(closed, FIXTURE_PROBE_MS, counting, () =>
          Promise.reject(new Error('invented resolver failure')),
        ),
      ).toBe('error');
      expect(
        await probePort(closed, FIXTURE_PROBE_MS, counting, () =>
          Promise.resolve([]),
        ),
      ).toBe('error');
      const late = delay(FIXTURE_PROBE_MS * 2).then(() => [
        { address: '127.0.0.1' },
      ]);
      expect(
        await probePort(closed, FIXTURE_PROBE_MS, counting, () => late),
      ).toBe('timeout');
      await late;
      expect(opened).toBe(0);
    } finally {
      await new Promise((done) => held.close(done));
    }
  });

  it(
    'keeps the check label but not the error text when a measurement fails',
    async () => {
      const secret = randomBytes(16).toString('base64url');
      const { phase } = start(
        dir,
        process.execPath,
        ['-e', 'undefined'],
        FIXTURE_RUN_MS,
      );
      const failure = await runChecks(phase, [
        [
          'launcher alive',
          () => Promise.reject(new Error(`invented ${secret}`)),
          false,
        ],
      ]).then(
        () => null,
        (error: unknown) => error,
      );
      const shown = inspect(failure, { depth: 10, showHidden: true });
      expect(shown).toContain('measuring launcher alive');
      expect(shown).not.toContain(secret);
    },
    LAUNCH_TIMEOUT_MS,
  );

  it(
    'says no live member was captured when the counted survivor was gone before the snapshot',
    async () => {
      const { launcher, phase } = start(
        dir,
        process.execPath,
        ['-e', 'undefined'],
        FIXTURE_RUN_MS,
      );
      const failure = await runChecks(
        phase,
        cleanupChecks({
          code: 0,
          survivors: 1,
          observations: { status: 'none-captured', elapsedMs: 0, members: [] },
          output: '',
          launcher,
          port: await freePort(),
        }),
      ).then(
        () => null,
        (error: unknown) => error,
      );
      const shown = inspect(failure, { depth: 10, showHidden: true });
      expect(shown).toContain(
        'checking survivors before reaping [no live member captured after count, 0 ms] (observed 1)',
      );
    },
    LAUNCH_TIMEOUT_MS,
  );
});
