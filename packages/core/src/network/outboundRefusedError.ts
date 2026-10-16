export class OutboundRefusedError extends Error {
  constructor(reason: string) {
    super(`Outbound request refused: ${reason}`);
    this.name = 'OutboundRefusedError';
  }
}
