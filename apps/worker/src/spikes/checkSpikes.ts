import { projectPacks, schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import type { SpikeCheckOutcome, SpikeDeps } from '../types.ts';
import { deliverSpikes } from './deliverSpikes.ts';
import { detectSpike } from './detectSpike.ts';
import { spikeSettings } from './spikeSettings.ts';

export async function checkSpikes(deps: SpikeDeps): Promise<SpikeCheckOutcome> {
  const now = deps.now();
  const outcome: SpikeCheckOutcome = { detected: 0, sent: 0, failed: 0 };
  let retry: Error | null = null;
  for (const project of await deps.db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.draft, false))) {
    try {
      const settings = spikeSettings(
        projectPacks(deps.packs, project),
        deps.config,
      );
      if (await detectSpike(deps, project, settings, now))
        outcome.detected += 1;
      const delivered = await deliverSpikes(deps, project.id, now);
      outcome.sent += delivered.sent;
      outcome.failed += delivered.failed;
      retry ??= delivered.retry;
    } catch (error) {
      deps.logger.error(
        { err: error, projectId: project.id },
        'Spike check failed for this project; other projects continue',
      );
      retry ??= new Error('Spike check failed', { cause: error });
    }
  }
  if (retry !== null) throw retry;
  return outcome;
}
