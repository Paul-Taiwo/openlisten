import { OutputRejectedError, WebhookGoneError } from '@openlisten/outputs';

import type { DeliveryFailure } from '../types.ts';

export function deliveryFailure(error: unknown): DeliveryFailure {
  const definitive = error instanceof OutputRejectedError;
  return {
    status: definitive ? 'failed' : 'retrying',
    lastError: error instanceof Error ? error.message : String(error),
    definitive,
    gone: error instanceof WebhookGoneError,
  };
}
