import { refusalOutcome } from '@openlisten/core';

import type { ConnectionCheck } from '../types.ts';

export function connectionOutcome(
  request: Promise<Response>,
): Promise<ConnectionCheck> {
  return request.then(
    (response) => (response.ok ? 'ok' : 'failed'),
    (error: unknown) => refusalOutcome(error) ?? 'failed',
  );
}
