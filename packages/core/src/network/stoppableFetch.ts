import { WorkStoppedError } from './workStoppedError.ts';

export function stoppableFetch<Args extends unknown[]>(
  fetcher: (...args: Args) => Promise<Response>,
  signal: AbortSignal,
): (...args: Args) => Promise<Response> {
  return (...args) => {
    if (signal.aborted) return Promise.reject(new WorkStoppedError());
    return fetcher(...args);
  };
}
