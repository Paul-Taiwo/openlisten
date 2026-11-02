import { WorkStoppedError } from './workStoppedError.ts';

export function stoppedWork(error: unknown): boolean {
  let link = error;
  while (link instanceof Error) {
    if (link instanceof WorkStoppedError) return true;
    link = link.cause;
  }
  return false;
}
