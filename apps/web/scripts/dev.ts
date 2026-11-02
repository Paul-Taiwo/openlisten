import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  INVALID_ARGS_EXIT_CODE,
  ROOT_ENV_PATH,
  loadInfraEnv,
} from '@openlisten/core';

import { devListener } from './devListener.ts';
import { superviseGroup } from './superviseGroup.ts';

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

process.exit(
  await superviseGroup({
    start: () =>
      spawn(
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
          env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
          stdio: 'inherit',
          detached: true,
        },
      ),
    onError: (error) => {
      process.stderr.write(
        `Next could not start (${error.message}). Openlisten did not start.\n`,
      );
    },
  }),
);
