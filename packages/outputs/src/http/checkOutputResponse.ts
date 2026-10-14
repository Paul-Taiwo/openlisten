import { OutputRejectedError } from './outputRejectedError.ts';

export function checkOutputResponse(response: Response): void {
  if (response.ok) return;
  if (
    response.status >= 400 &&
    response.status < 500 &&
    response.status !== 429
  ) {
    throw new OutputRejectedError(response.status, { cause: null });
  }
  throw new Error(`Output request failed (HTTP ${String(response.status)})`);
}
