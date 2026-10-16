import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryEnv = fileURLToPath(
  new URL('../../../../.env', import.meta.url),
);
const GUARD_CODE = 'EOPENLISTENENVGUARD';
const { readFile, open } = fsPromises;

function guarded(path: unknown) {
  return typeof path === 'string' && resolve(path) === repositoryEnv;
}

function refusal() {
  return Object.assign(
    new Error('Test guard refused to read the repository .env'),
    { code: GUARD_CODE },
  );
}

Object.defineProperty(fsPromises, 'readFile', {
  value: (...args: Parameters<typeof readFile>) =>
    guarded(args[0]) ? Promise.reject(refusal()) : readFile(...args),
});
Object.defineProperty(fsPromises, 'open', {
  value: (...args: Parameters<typeof open>) =>
    guarded(args[0]) ? Promise.reject(refusal()) : open(...args),
});
syncBuiltinESMExports();
