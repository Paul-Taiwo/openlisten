import { randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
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

import { INVALID_ARGS_EXIT_CODE } from '../src/constants.ts';
import {
  REPOSITORY_ROOT,
  reapOwned,
  run,
  PROCESS_TEST_TIMEOUT_MS,
} from './process/ownedProcess.ts';

vi.setConfig({ testTimeout: PROCESS_TEST_TIMEOUT_MS });

const GUARD_CODE = 'EOPENLISTENENVGUARD';
const SCRIPTS = join(REPOSITORY_ROOT, 'packages/core/src/scripts');
let canary: string;

beforeAll(async () => {
  const dir = join(
    REPOSITORY_ROOT,
    'out',
    `accounts-cli-${randomBytes(4).toString('hex')}`,
  );
  await mkdir(dir, { recursive: true });
  canary = join(dir, '.env');
  await writeFile(canary, 'DATABASE_URL=invented-canary\n');
});

afterAll(async () => {
  await rm(join(canary, '..'), { recursive: true, force: true });
});

afterEach(reapOwned);

function cli(script: string, args: string[]) {
  return run(
    process.execPath,
    [join(SCRIPTS, script), ...args, '--infra-env', canary],
    REPOSITORY_ROOT,
    { PATH: process.env.PATH },
  );
}

describe('account commands check their arguments before loading anything', () => {
  it.each([
    ['accountsIssue.ts', []],
    ['accountsIssue.ts', ['bootstrap', 'a@example.test']],
    ['accountsIssue.ts', ['password-reset']],
    ['accountsIssue.ts', ['password-reset', 'not-an-email']],
    ['accountsIssue.ts', ['recovery', 'a@example.test']],
    ['accountsIssue.ts', ['password-reset', 'a@example.test', 'extra']],
    ['accountsIssue.ts', ['bootstrap', '--bogus']],
    ['accountsUnlock.ts', []],
    ['accountsUnlock.ts', ['not-an-email']],
    ['accountsUnlock.ts', ['a@example.test', '127.0.0.1', 'extra']],
  ])('%s refuses %j without reading the env file', async (script, args) => {
    const { code, output } = await cli(script, args);
    expect(code).toBe(INVALID_ARGS_EXIT_CODE);
    expect(output).not.toContain(GUARD_CODE);
  });

  it.each([
    ['accountsIssue.ts', ['bootstrap']],
    ['accountsIssue.ts', ['password-reset', 'a@example.test']],
    ['accountsUnlock.ts', ['a@example.test']],
    ['accountsUnlock.ts', ['a@example.test', '127.0.0.1']],
  ])('%s accepts %j and only then reads the env file', async (script, args) => {
    const { code, output } = await cli(script, args);
    expect(code).toBe(1);
    expect(output).toContain(GUARD_CODE);
  });
});
