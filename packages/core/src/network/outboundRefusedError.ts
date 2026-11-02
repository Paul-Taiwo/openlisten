import type { OutboundRefusalKind } from '../types.ts';

export class OutboundRefusedError extends Error {
  constructor(
    readonly kind: OutboundRefusalKind,
    readonly reason: string,
    readonly dispatched = true,
    options?: ErrorOptions,
  ) {
    super(`Outbound request refused: ${reason}`, options);
    this.name = 'OutboundRefusedError';
  }
}
