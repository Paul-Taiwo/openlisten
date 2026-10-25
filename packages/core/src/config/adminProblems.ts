import { ADMIN_CONFIG_KEYS, PRICE_CONFIG_KEYS } from '../constants.ts';
import { configSchema } from '../schemas.ts';
import type { AdminSettings } from '../types.ts';

export function adminProblems({ values }: AdminSettings): string[] {
  return [...ADMIN_CONFIG_KEYS, ...PRICE_CONFIG_KEYS].filter(
    (key) =>
      values[key] !== undefined &&
      !configSchema.shape[key].safeParse(values[key]).success,
  );
}
