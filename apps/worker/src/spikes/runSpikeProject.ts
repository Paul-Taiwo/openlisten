import { projectPacks, type Project } from '@openlisten/core';

import { MS_PER_MINUTE, SPIKE_LATE_CHECKS } from '../constants.ts';
import type { SpikeDeps, SpikeProjectOutcome } from '../types.ts';
import { deliverSpikes } from './deliverSpikes.ts';
import { detectSpike } from './detectSpike.ts';
import { spikeSettings } from './spikeSettings.ts';

export async function runSpikeProject(
  deps: SpikeDeps,
  project: Project,
  observedAt: Date,
): Promise<SpikeProjectOutcome> {
  const now = deps.now();
  const late =
    now.getTime() - observedAt.getTime() >
    SPIKE_LATE_CHECKS * deps.config.SPIKE_CHECK_MINUTES * MS_PER_MINUTE;
  const settings = spikeSettings(
    projectPacks(deps.packs, project),
    deps.config,
  );
  const detected =
    deps.classifying &&
    !deps.signal.aborted &&
    (await detectSpike(deps, project, settings, late ? now : observedAt, now));
  const delivered = await deliverSpikes(deps, project.id, now);
  return {
    detected: detected ? 1 : 0,
    sent: delivered.sent,
    failed: delivered.failed,
    retry: delivered.retry,
  };
}
