import type { z } from 'zod';

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export type LlmOutcome<T> =
  | { status: 'ok'; value: T; usage: LlmUsage | null }
  | { status: 'invalid' | 'refused'; usage: LlmUsage | null };

export interface LlmRequest<T> {
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  schemaName: string;
}

export interface LlmProvider {
  model: string;
  billedCallsPerRequest: number;
  complete<T>(request: LlmRequest<T>): Promise<LlmOutcome<T>>;
}

export function parseOutput<T>(
  text: string,
  schema: z.ZodType<T>,
  usage: LlmUsage | null,
): LlmOutcome<T> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { status: 'invalid', usage };
  }
  const parsed = schema.safeParse(json);
  return parsed.success
    ? { status: 'ok', value: parsed.data, usage }
    : { status: 'invalid', usage };
}

const REQUEST_TIMEOUT_STATUS = 408;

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

export function isDefinitiveRejection(status: unknown): status is number {
  return (
    typeof status === 'number' &&
    status >= 400 &&
    status < 500 &&
    status !== REQUEST_TIMEOUT_STATUS
  );
}
