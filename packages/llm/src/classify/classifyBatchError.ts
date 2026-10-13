import type { LlmUsage } from '../types.ts';

export class ClassifyBatchError extends Error {
  constructor(
    readonly usage: LlmUsage | null,
    readonly completedAttempts: number,
    readonly definitive: boolean,
    options: { cause: unknown },
  ) {
    super(`Classification request failed: ${String(options.cause)}`, options);
    this.name = 'ClassifyBatchError';
  }
}
