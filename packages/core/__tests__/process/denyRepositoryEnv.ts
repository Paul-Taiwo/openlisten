import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CHECKOUT } from './checkout.ts';

const GUARD_CODE = 'EOPENLISTENENVGUARD';
const ENV_FILE = /^\.env(\..+)?$/;
const ALLOWED = '.env.example';

function pathOf(target: unknown) {
  if (target instanceof URL) return fileURLToPath(target);
  if (typeof target === 'string') return target;
  if (Buffer.isBuffer(target)) return target.toString();
  return null;
}

function guarded(target: unknown) {
  const path = pathOf(target);
  if (path === null) return false;
  const name = basename(path);
  const inside = relative(CHECKOUT, resolve(path));
  return (
    ENV_FILE.test(name) &&
    name !== ALLOWED &&
    !inside.startsWith('..') &&
    !isAbsolute(inside)
  );
}

function refusal() {
  return Object.assign(
    new Error('Test guard refused to read a repository env file'),
    { code: GUARD_CODE },
  );
}

type Original = (...args: never[]) => unknown;
type Wrapped = (...args: unknown[]) => unknown;

function call(original: Original, args: unknown[]) {
  const result: unknown = Reflect.apply(original, undefined, args);
  return result;
}

function wrapSync(original: Original): Wrapped {
  return (...args) => {
    if (guarded(args[0])) throw refusal();
    return call(original, args);
  };
}

function wrapPromise(original: Original): Wrapped {
  return (...args) =>
    guarded(args[0]) ? Promise.reject(refusal()) : call(original, args);
}

function wrapCallback(original: Original): Wrapped {
  return (...args) => {
    if (!guarded(args[0])) return call(original, args);
    const callback = args.at(-1);
    if (typeof callback === 'function')
      process.nextTick(() => {
        Reflect.apply(callback, undefined, [refusal()]);
      });
    return undefined;
  };
}

function patch(target: object, name: string, value: unknown) {
  Object.defineProperty(target, name, { value });
}

patch(fs, 'readFileSync', wrapSync(fs.readFileSync));
patch(fs, 'openSync', wrapSync(fs.openSync));
patch(fs, 'createReadStream', wrapSync(fs.createReadStream));
patch(fs, 'readFile', wrapCallback(fs.readFile));
patch(fs, 'open', wrapCallback(fs.open));
patch(fsPromises, 'readFile', wrapPromise(fsPromises.readFile));
patch(fsPromises, 'open', wrapPromise(fsPromises.open));
syncBuiltinESMExports();
