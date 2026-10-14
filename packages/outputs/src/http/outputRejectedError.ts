export class OutputRejectedError extends Error {
  constructor(
    readonly status: number,
    options: { cause: unknown; protocol?: 'HTTP' | 'SMTP' },
  ) {
    super(
      `Output rejected the request (${options.protocol ?? 'HTTP'} ${String(status)})`,
      options,
    );
    this.name = 'OutputRejectedError';
  }
}
