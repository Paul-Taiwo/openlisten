import type { OutputOptions } from '../types.ts';

export function fetchOutput(
  url: string | URL,
  init: RequestInit,
  options: OutputOptions,
): Promise<Response> {
  const fetch = options.fetch ?? globalThis.fetch;
  return fetch(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(options.timeoutMs),
  });
}
