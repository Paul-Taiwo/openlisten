import type { XConfig } from '../types.ts';

export function xPollIntervalMinutes(config: XConfig): number {
  return config.surgeMode
    ? config.surgePollIntervalMinutes
    : config.pollIntervalMinutes;
}
