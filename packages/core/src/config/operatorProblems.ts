import { OPERATOR_CONFIG_KEYS, PRICE_CONFIG_KEYS } from '../constants.ts';
import { configSchema } from '../schemas.ts';
import type { OperatorSettings } from '../types.ts';

export function operatorProblems({ values }: OperatorSettings): string[] {
  return [...OPERATOR_CONFIG_KEYS, ...PRICE_CONFIG_KEYS].filter(
    (key) =>
      values[key] !== undefined &&
      !configSchema.shape[key].safeParse(values[key]).success,
  );
}
