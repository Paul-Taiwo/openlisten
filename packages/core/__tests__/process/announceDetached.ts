import childProcess, { type ChildProcess } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const original = childProcess.spawn;

function detached(args: unknown[]) {
  return args.some(
    (arg) =>
      typeof arg === 'object' &&
      arg !== null &&
      'detached' in arg &&
      arg.detached === true,
  );
}

childProcess.spawn = ((...args: unknown[]) => {
  const child = Reflect.apply(original, childProcess, args) as ChildProcess;
  if (detached(args) && child.pid !== undefined)
    process.stderr.write(
      `own=${String(child.pid)}\nspawned=${String(child.pid)} by=${String(process.pid)}\n`,
    );
  return child;
}) as typeof childProcess.spawn;
syncBuiltinESMExports();
