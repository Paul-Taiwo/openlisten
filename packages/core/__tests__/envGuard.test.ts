import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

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
  REPOSITORY_ROOT,
  reapOwned,
  run,
  PROCESS_TEST_TIMEOUT_MS,
} from './process/ownedProcess.ts';

vi.setConfig({ testTimeout: PROCESS_TEST_TIMEOUT_MS });

const CHILD_SUITE = { timeout: CHILD_TIMEOUT_MS };

const GUARD_CODE = 'EOPENLISTENENVGUARD';
const CANARY = `invented-canary-${randomBytes(8).toString('hex')}`;
let inside: string;
let outside: string;

beforeAll(async () => {
  inside = join(
    REPOSITORY_ROOT,
    'out',
    `env-guard-${randomBytes(4).toString('hex')}`,
  );
  await mkdir(join(inside, 'apps/web'), { recursive: true });
  for (const name of ['.env', '.env.local', 'apps/web/.env.development'])
    await writeFile(join(inside, name), `DATABASE_URL=${CANARY}\n`);
  outside = await mkdtemp(join(tmpdir(), 'openlisten-guard-'));
  await writeFile(join(outside, 'infra.env'), `DATABASE_URL=${CANARY}\n`);
});

afterAll(async () => {
  await rm(inside, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

afterEach(reapOwned);

function readAll(path: string) {
  const url = pathToFileURL(path).href;
  return `
    const fs = require('node:fs');
    const reads = {
      readFileSync: () => fs.readFileSync(${JSON.stringify(path)}, 'utf8'),
      readFileSyncUrl: () => fs.readFileSync(new URL(${JSON.stringify(url)}), 'utf8'),
      openSync: () => fs.openSync(${JSON.stringify(path)}, 'r'),
      createReadStream: () => new Promise((done, fail) => fs.createReadStream(${JSON.stringify(path)}).on('data', done).on('error', fail)),
      readFile: () => new Promise((done, fail) => fs.readFile(${JSON.stringify(path)}, (error, data) => (error ? fail(error) : done(data)))),
      promisesReadFile: () => fs.promises.readFile(${JSON.stringify(path)}),
      promisesOpen: () => fs.promises.open(${JSON.stringify(path)}).then((handle) => handle.close()),
    };
    (async () => {
      const results = {};
      for (const [name, read] of Object.entries(reads)) {
        try { await read(); results[name] = 'read'; } catch (error) { results[name] = error.code; }
      }
      console.log('results=' + JSON.stringify(results));
    })();
  `;
}

function results(output: string) {
  return JSON.parse(/results=(.*)/.exec(output)?.[1] ?? '{}') as Record<
    string,
    string
  >;
}

describe('the repository env guard in child processes', CHILD_SUITE, () => {
  it.each(['.env', '.env.local', 'apps/web/.env.development'])(
    'refuses every read of %s inside the checkout, even from a fresh env',
    async (name) => {
      const { output } = await run(
        process.execPath,
        ['-e', readAll(join(inside, name))],
        inside,
        { PATH: process.env.PATH },
      );
      expect(output).not.toContain(CANARY);
      expect(Object.values(results(output))).toEqual(
        Array<string>(7).fill(GUARD_CODE),
      );
    },
  );

  it('still reads an owned invented file outside the checkout', async () => {
    const { output } = await run(
      process.execPath,
      ['-e', readAll(join(outside, 'infra.env'))],
      outside,
      { PATH: process.env.PATH },
    );
    expect(Object.values(results(output))).toEqual(
      Array<string>(7).fill('read'),
    );
  });

  it('keeps the guard through pnpm and tsx grandchildren', async () => {
    const { code, output } = await run(
      'pnpm',
      ['db:migrate', '--infra-env', join(inside, '.env')],
      REPOSITORY_ROOT,
      { PATH: process.env.PATH, HOME: process.env.HOME },
    );
    expect(code).toBe(1);
    expect(output).toContain(GUARD_CODE);
    expect(output).not.toContain(CANARY);
  });
});
