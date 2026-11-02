import { UNLABELLED } from '@openlisten/core';

import {
  AUTHOR_DISPLAY_LIMIT,
  CURRENCY_DECIMALS,
  SPIKE_NUMBER_DECIMALS,
  UNKNOWN_AUTHOR,
} from '../constants.ts';
import { clipText } from '../text/clipText.ts';
import type { ChatSection, SpikeAlert } from '../types.ts';
import { spikePostPreview } from './spikePostPreview.ts';

function displayNumber(value: number): string {
  return String(Number(value.toFixed(SPIKE_NUMBER_DECIMALS)));
}

export function spikeSections(alert: SpikeAlert): ChatSection[] {
  const heading = [
    `URGENT: conversation spike for ${alert.project.name}`,
    `Detected at ${alert.detectedAt.toISOString()}`,
    `Mentions: ${String(alert.mentions)} in ${String(alert.windowMinutes)} min (baseline ${displayNumber(alert.baselinePerWindow)} per window); distinct authors: ${String(alert.authors)}`,
    `Weighted count: ${displayNumber(alert.weightedCount)}; founder-tagged posts: ${String(alert.founderTags)}`,
    `Labels: ${alert.labelCounts.map(({ label, count }) => `${label}: ${String(count)}`).join('; ') || 'none'}`,
  ];
  const { surge } = alert;
  if (surge !== null) {
    const cost = `projected $${surge.projectedCostUsd.toFixed(CURRENCY_DECIMALS)}, $${surge.remainingBudgetUsd.toFixed(CURRENCY_DECIMALS)} left`;
    heading.push(
      surge.grantedHours === 0
        ? `X surge skipped: would exceed the X cap; requested ${displayNumber(surge.requestedHours)} h; ${cost}`
        : `X surge on for ${displayNumber(surge.grantedHours)} h of ${displayNumber(surge.requestedHours)} h; ${cost}${surge.until === null ? '' : `; until ${surge.until.toISOString()}`}`,
    );
  }
  heading.push(
    alert.topPosts.length === 0 ? 'Top posts: none available' : 'Top posts:',
  );
  return [
    { text: heading.join('\n') },
    ...alert.topPosts.map((post, index) => ({
      text: [
        `${String(index + 1)}. ${post.sourceType} · ${clipText(post.author ?? UNKNOWN_AUTHOR, AUTHOR_DISPLAY_LIMIT)} · ${post.label ?? UNLABELLED}`,
        `Relevance: ${post.relevance === null ? 'unscored' : `${String(post.relevance)}/100`}; posted ${post.createdAt.toISOString()}`,
        `Founders tagged: ${post.foundersTagged.map((handle) => `@${handle}`).join(', ') || 'none'}`,
        spikePostPreview(post),
      ].join('\n'),
      url: post.url,
    })),
  ];
}
