import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  INVALID_ARGS_EXIT_CODE,
  ROOT_ENV_PATH,
  loadInfraEnv,
} from '@openlisten/core';

import { devListener } from './devListener.ts';

const SIGNALS = ['SIGINT', 'SIGTERM'] as const;
const SIGNAL_EXIT_BASE = 128;

function fail(message: string, code = 1): never {
  process.stderr.write(`${message}. Openlisten did not start.\n`);
  process.exit(code);
}

function readPath() {
  try {
    return parseArgs({
      options: { 'infra-env': { type: 'string', default: ROOT_ENV_PATH } },
      strict: true,
      allowPositionals: false,
    }).values['infra-env'];
  } catch {
    return fail('Pass at most --infra-env <path>', INVALID_ARGS_EXIT_CODE);
  }
}

const infra = await loadInfraEnv(readPath(), process.env);
if (infra.status === 'refused') fail(infra.reason);
const listener = devListener(infra.config.APP_URL);
if (listener.status === 'refused') fail(listener.reason);

const next = spawn(
  process.execPath,
  [
    fileURLToPath(import.meta.resolve('next/dist/bin/next')),
    'dev',
    '--hostname',
    listener.host,
    '--port',
    listener.port,
  ],
  {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: process.env,
    stdio: 'inherit',
  },
);
for (const signal of SIGNALS)
  process.on(signal, () => {
    next.kill(signal);
  });
next.once('error', (error) => {
  fail(`Next could not start (${error.message})`);
});
next.once('exit', (code, signal) => {
  process.exit(
    signal === null
      ? (code ?? 1)
      : SIGNAL_EXIT_BASE + constants.signals[signal],
  );
});
