import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  GUARDED_NODE_OPTIONS,
  REPOSITORY_ROOT,
  reapOwned,
  run,
  PROCESS_TEST_TIMEOUT_MS,
} from '../../../packages/core/__tests__/process/ownedProcess.ts';

vi.setConfig({ testTimeout: PROCESS_TEST_TIMEOUT_MS });

const ENTRY_TIMEOUT_MS = 60_000;
const INVALID_ARGS = 2;
const REFUSED = 'ECONNREFUSED 127.0.0.1:1';
const WORKSPACE = '00000000-0000-4000-8000-0000000000aa';
const CORE = join(REPOSITORY_ROOT, 'packages/core');
const WORKER = join(REPOSITORY_ROOT, 'apps/worker');
const password = randomBytes(12).toString('hex');
const unreachable = `postgres://openlisten:${password}@127.0.0.1:1/none`;
const infra = [
  `DATABASE_URL=${unreachable}`,
  'REDIS_URL=redis://127.0.0.1:1',
  `ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`,
];
const COMMANDS = [
  {
    script: 'db:seed',
    args: ['--workspace', WORKSPACE],
    dir: CORE,
    marker: REFUSED,
  },
  {
    script: 'packs:check-handles',
    args: ['--project', WORKSPACE],
    dir: CORE,
    marker: REFUSED,
  },
  {
    script: 'accounts:issue',
    args: ['bootstrap'],
    dir: CORE,
    marker: REFUSED,
  },
  {
    script: 'accounts:unlock',
    args: ['a@example.test'],
    dir: CORE,
    marker: REFUSED,
  },
  {
    script: 'settings:reset',
    args: ['--workspace', WORKSPACE, '--dry-run'],
    dir: CORE,
    marker: 'Settings reset failed',
  },
  {
    script: 'routes:add',
    args: ['--project', 'x'],
    dir: WORKER,
    marker: 'Pipe the output config',
  },
  {
    script: 'project:founders',
    args: ['--project', 'x', '--handles', 'a'],
    dir: WORKER,
    marker: REFUSED,
  },
  {
    script: 'worker:redrive',
    args: ['--workspace', WORKSPACE, '--family', 'classify'],
    dir: WORKER,
    marker: REFUSED,
  },
];
const PLACES = ['root', 'package'] as const;
let dir: string;
let file: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'openlisten-entry-'));
  file = await envFile('infra.env', infra);
});

afterAll(async () => {
  await reapOwned();
  await rm(dir, { recursive: true, force: true });
});

async function envFile(name: string, lines: string[]) {
  const path = join(dir, name);
  await writeFile(path, `${lines.join('\n')}\n`);
  return path;
}

function pnpm(
  cwd: string,
  args: string[],
  exported: NodeJS.ProcessEnv = {},
  until?: RegExp,
) {
  return run(
    'pnpm',
    args,
    cwd,
    {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_OPTIONS: GUARDED_NODE_OPTIONS,
      ...exported,
    },
    { until },
  );
}

function expectInfraBoundary(output: string, marker: string) {
  expect(output).toContain(marker);
  expect(output).not.toContain('is missing');
  expect(output).not.toContain('could not be read');
  expect(output).not.toContain(password);
}

describe('every local command loads the infrastructure file', () => {
  it.concurrent.for(
    COMMANDS.flatMap((command) =>
      PLACES.map((place) => ({ ...command, place })),
    ),
  )(
    '$script from the $place reaches its boundary',
    { timeout: ENTRY_TIMEOUT_MS },
    async ({ script, args, dir: packageDir, marker, place }) => {
      const { code, output } = await pnpm(
        place === 'root' ? REPOSITORY_ROOT : packageDir,
        [script, ...args, '--infra-env', file],
      );
      expect(code).toBe(1);
      expectInfraBoundary(output, marker);
    },
  );
});

describe('the worker entry', () => {
  it.concurrent.for([
    {
      name: 'pnpm worker:dev from the root',
      cwd: REPOSITORY_ROOT,
      script: 'worker:dev',
    },
    { name: 'pnpm dev from the package', cwd: WORKER, script: 'dev' },
    { name: 'pnpm start from the package', cwd: WORKER, script: 'start' },
  ])(
    '$name reaches the unreachable database',
    { timeout: ENTRY_TIMEOUT_MS },
    async ({ cwd, script }) => {
      const { output } = await pnpm(
        cwd,
        [script, '--infra-env', file],
        {},
        new RegExp(REFUSED),
      );
      expectInfraBoundary(output, REFUSED);
      expect(output).not.toContain('Migrations applied');
      expect(output).not.toContain('is not allowed in NODE_OPTIONS');
    },
  );

  it(
    'refuses unknown flags before loading anything',
    async () => {
      const { code, output } = await pnpm(WORKER, ['start', '--bogus']);
      expect(code).toBe(INVALID_ARGS);
      expect(output).not.toContain(REFUSED);
    },
    ENTRY_TIMEOUT_MS,
  );
});

describe('the shared loader through a real command', () => {
  const seed = ['db:seed', '--workspace', WORKSPACE, '--infra-env'];

  it(
    'resolves a relative path from where the command was typed',
    async () => {
      const [fromRoot, fromPackage] = await Promise.all([
        pnpm(REPOSITORY_ROOT, [...seed, relative(REPOSITORY_ROOT, file)]),
        pnpm(CORE, [...seed, relative(CORE, file)]),
      ]);
      expectInfraBoundary(fromRoot.output, REFUSED);
      expectInfraBoundary(fromPackage.output, REFUSED);
    },
    ENTRY_TIMEOUT_MS,
  );

  it(
    'lets exported values win over the file, including a blank one',
    async () => {
      const broken = await envFile('broken.env', [
        'DATABASE_URL=not a url',
        'REDIS_URL=redis://127.0.0.1:1',
      ]);
      const [exportedValid, exportedInvalid, exportedBlank] = await Promise.all(
        [
          pnpm(REPOSITORY_ROOT, [...seed, broken], {
            DATABASE_URL: unreachable,
          }),
          pnpm(REPOSITORY_ROOT, [...seed, file], { DATABASE_URL: 'not a url' }),
          pnpm(REPOSITORY_ROOT, [...seed, file], { DATABASE_URL: '' }),
        ],
      );
      expectInfraBoundary(exportedValid.output, REFUSED);
      expect(exportedInvalid.output).toContain(
        'DATABASE_URL is not a valid URL',
      );
      expect(exportedBlank.output).toContain('DATABASE_URL');
      expect(exportedBlank.output).not.toContain(REFUSED);
    },
    ENTRY_TIMEOUT_MS,
  );

  it(
    'refuses a missing file with nothing exported, and an unreadable file',
    async () => {
      const [missing, unreadable] = await Promise.all([
        pnpm(REPOSITORY_ROOT, [...seed, join(dir, 'absent.env')]),
        pnpm(REPOSITORY_ROOT, [...seed, dir]),
      ]);
      expect(missing.output).toContain('DATABASE_URL is missing');
      expect(unreadable.output).toContain('could not be read (EISDIR)');
      for (const { code, output } of [missing, unreadable]) {
        expect(code).toBe(1);
        expect(output).not.toContain(REFUSED);
      }
    },
    ENTRY_TIMEOUT_MS,
  );
});
