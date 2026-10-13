import type { z } from 'zod';

import type { LlmOutcome, LlmUsage } from '../types.ts';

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
