export class OutputRejectedError extends Error {
  readonly unproven: boolean;

  constructor(
    readonly status: number,
    options: { cause: unknown; protocol?: 'HTTP' | 'SMTP'; unproven?: boolean },
  ) {
    super(
      `Output rejected the request (${options.protocol ?? 'HTTP'} ${String(status)})`,
      options,
    );
    this.name = 'OutputRejectedError';
    this.unproven = options.unproven ?? false;
  }
}
