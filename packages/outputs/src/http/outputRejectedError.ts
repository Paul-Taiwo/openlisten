export class OutputRejectedError extends Error {
  constructor(
    readonly status: number,
    options: { cause: unknown },
  ) {
    super(`Output rejected the request (HTTP ${String(status)})`, options);
    this.name = 'OutputRejectedError';
  }
}
