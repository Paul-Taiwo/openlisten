import { OPERATOR_MAXIMA, OPERATOR_MINIMA } from '../constants.ts';
import type { Config, OperatorLimits } from '../types.ts';

export function applyLimits(config: Config, limits: OperatorLimits): Config {
  return {
    ...config,
    ...Object.fromEntries(
      OPERATOR_MAXIMA.map(([key, limit]) => [
        key,
        Math.min(config[key], limits[limit]),
      ]),
    ),
    ...Object.fromEntries(
      OPERATOR_MINIMA.map(([key, limit]) => [
        key,
        Math.max(config[key], limits[limit]),
      ]),
    ),
  };
}
