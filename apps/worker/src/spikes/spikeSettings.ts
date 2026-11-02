import type { Config, RegionPack } from '@openlisten/core';

import type { SpikeSettings } from '../types.ts';

export function spikeSettings(
  packs: RegionPack[],
  config: Config,
): SpikeSettings {
  const shared = {
    minAuthors: config.SPIKE_MIN_AUTHORS,
    minRelevance: config.SPIKE_MIN_RELEVANCE,
    weights: {
      bug: config.SPIKE_WEIGHT_BUG,
      feature_request: config.SPIKE_WEIGHT_FEATURE_REQUEST,
      complaint: config.SPIKE_WEIGHT_COMPLAINT,
      question: config.SPIKE_WEIGHT_QUESTION,
      lead: config.SPIKE_WEIGHT_LEAD,
      praise: config.SPIKE_WEIGHT_PRAISE,
      competitor_mention: config.SPIKE_WEIGHT_COMPETITOR_MENTION,
      other: config.SPIKE_WEIGHT_OTHER,
    },
  };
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
      ...shared,
    };
  }
  return {
    windowMinutes: config.SPIKE_WINDOW_MINUTES,
    minMentions: config.SPIKE_MIN_MENTIONS,
    baselineMultiplier: config.SPIKE_BASELINE_MULTIPLIER,
    baselineDays: config.SPIKE_BASELINE_DAYS,
    ceoTagWeight: config.SPIKE_CEO_TAG_WEIGHT,
    surgeHours: config.SPIKE_SURGE_HOURS,
    ...shared,
  };
}
