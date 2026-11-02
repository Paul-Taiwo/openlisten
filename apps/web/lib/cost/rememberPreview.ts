import 'server-only';

import { SECONDS_PER_HOUR, type Config } from '@openlisten/core';
import {
  xPreviewKey,
  type XCostPreview,
  type XInput,
} from '@openlisten/sources';

import { MS_PER_SECOND, PREVIEW_MEMORY_KEY } from '../constants.ts';
import { serverRedis } from '../server/serverRedis.ts';
import type { PreviewMemory } from '../types.ts';

export async function rememberPreview(
  projectId: string,
  input: XInput,
  preview: XCostPreview,
  config: Config,
  now: Date,
): Promise<void> {
  const ageSeconds = Math.floor(
    (now.getTime() - Date.parse(preview.sampledAt)) / MS_PER_SECOND,
  );
  const ttl = config.X_PREVIEW_MEMORY_HOURS * SECONDS_PER_HOUR - ageSeconds;
  if (ttl <= 0) return;
  const memory: PreviewMemory = {
    fingerprint: xPreviewKey(input),
    sampledAt: preview.sampledAt,
    estimatedMonthlyCostUsd: preview.estimatedMonthlyCostUsd,
    lowerBound: preview.lowerBound,
  };
  await serverRedis().set(
    `${PREVIEW_MEMORY_KEY}:${projectId}`,
    JSON.stringify(memory),
    'EX',
    ttl,
  );
}
