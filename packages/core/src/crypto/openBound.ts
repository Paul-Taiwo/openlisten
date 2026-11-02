import type { z } from 'zod';

import { parseJson } from '../settings/parseJson.ts';
import { decryptBound } from './decryptBound.ts';

export function openBound<T>(
  ciphertext: string,
  key: string,
  context: string,
  schema: z.ZodType<T>,
): T | null {
  try {
    const parsed = schema.safeParse(
      parseJson(decryptBound(ciphertext, key, context)),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
