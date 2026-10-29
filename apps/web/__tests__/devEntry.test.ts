import { randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { runMigrations } from '@openlisten/core';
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
} from '../../../packages/core/__tests__/process/ownedProcess.ts';
import { devListener } from '../scripts/devListener.ts';
import type { TestDatabase } from '@openlisten/core';

const LAUNCH_TIMEOUT_MS = 30_000;
const READY_TIMEOUT_MS = 180_000;
const READY_POLL_MS = 500;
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

function launch(cwd: string, command: string, args: string[]) {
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
    { timeoutMs: READY_TIMEOUT_MS },
  );
}

async function firstResponse(url: string) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const response = await fetch(url, { redirect: 'manual' }).catch(() => null);
    if (response !== null) return response;
    await delay(READY_POLL_MS);
  }
  throw new Error(`No response from ${url}`);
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
      const before = new Set(owned);
      const running = launch(copy, process.execPath, [
        'scripts/dev.ts',
        '--infra-env',
        await envFile(`http://localhost:${String(port)}`),
      ]);
      const response = await firstResponse(
        `http://localhost:${String(port)}/login`,
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('Openlisten');
      const [launcher] = [...owned].filter((pid) => !before.has(pid));
      if (launcher === undefined)
        throw new Error('The launcher process is not owned');
      process.kill(launcher, 'SIGTERM');
      const { code, output, survivors } = await running;
      expect(code).toBe(0);
      expect(survivors).toBe(0);
      expect(output).toContain(`localhost:${String(port)}`);
      expect(output).not.toContain('is not allowed in NODE_OPTIONS');
      expect(liveProcess(launcher)).toBe(false);
      await expect(
        fetch(`http://localhost:${String(port)}/login`),
      ).rejects.toThrow();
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
});
