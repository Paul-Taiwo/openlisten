import { REQUEST_TIMEOUT_STATUS } from '../constants.ts';

export function isDefinitiveRejection(status: unknown): status is number {
  return (
    typeof status === 'number' &&
    status >= 400 &&
    status < 500 &&
    status !== REQUEST_TIMEOUT_STATUS
  );
}
