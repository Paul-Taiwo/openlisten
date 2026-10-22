export class LinearWithdrawnError extends Error {
  constructor(readonly reason: string) {
    super(`Linear request withdrawn (${reason})`);
    this.name = 'LinearWithdrawnError';
  }
}
