import type { Config, RegionPack } from '@openlisten/core';

import type { SpikeSettings } from '../types.ts';

export function spikeSettings(
  packs: RegionPack[],
  config: Config,
): SpikeSettings {
  const [first] = packs;
  if (first !== undefined) {
    const settings = first.spike_alerts;
    return {
      windowMinutes: settings.window_minutes,
      minMentions: settings.min_mentions,
      baselineMultiplier: settings.baseline_multiplier,
      baselineDays: settings.baseline_days,
      ceoTagWeight: settings.ceo_tag_weight,
      surgeHours: settings.surge_hours,
      minAuthors: config.SPIKE_MIN_AUTHORS,
    };
  }
  return {
    windowMinutes: config.SPIKE_WINDOW_MINUTES,
    minMentions: config.SPIKE_MIN_MENTIONS,
    baselineMultiplier: config.SPIKE_BASELINE_MULTIPLIER,
    baselineDays: config.SPIKE_BASELINE_DAYS,
    ceoTagWeight: config.SPIKE_CEO_TAG_WEIGHT,
    surgeHours: config.SPIKE_SURGE_HOURS,
    minAuthors: config.SPIKE_MIN_AUTHORS,
  };
}
