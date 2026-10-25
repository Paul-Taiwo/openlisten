import { ADMIN_MAXIMA, ADMIN_MINIMA } from '../constants.ts';
import type { Config, AdminLimits } from '../types.ts';

export function applyLimits(config: Config, limits: AdminLimits): Config {
  return {
    ...config,
    ...Object.fromEntries(
      ADMIN_MAXIMA.map(([key, limit]) => [
        key,
        Math.min(config[key], limits[limit]),
      ]),
    ),
    ...Object.fromEntries(
      ADMIN_MINIMA.map(([key, limit]) => [
        key,
        Math.max(config[key], limits[limit]),
      ]),
    ),
  };
}
