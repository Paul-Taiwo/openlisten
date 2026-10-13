export class LlmRejectedError extends Error {
  constructor(
    readonly status: number,
    options: { cause: unknown },
  ) {
    super(
      `LLM provider rejected the request (HTTP ${String(status)})`,
      options,
    );
    this.name = 'LlmRejectedError';
  }
}
