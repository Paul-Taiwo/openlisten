export class ProviderOutcomeError extends Error {
  readonly attributable: boolean;

  constructor(
    message: string,
    options: { cause: unknown; attributable: boolean },
  ) {
    super(message, { cause: options.cause });
    this.name = 'ProviderOutcomeError';
    this.attributable = options.attributable;
  }
}
