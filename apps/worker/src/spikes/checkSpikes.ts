import { projectPacks, schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import type { SpikeCheckOutcome, SpikeScan } from '../types.ts';
import { deliverSpikes } from './deliverSpikes.ts';
import { detectSpike } from './detectSpike.ts';
import { spikeSettings } from './spikeSettings.ts';

export async function checkSpikes(scan: SpikeScan): Promise<SpikeCheckOutcome> {
  const now = scan.now();
  const outcome: SpikeCheckOutcome = { detected: 0, sent: 0, failed: 0 };
  let retry: Error | null = null;
  for (const project of await scan.db
    .select()
    .from(schema.projects)
    .where(eq(schema.projects.draft, false))) {
    try {
      const admission = await scan.runtimeFor(project.id);
      if (admission.kind !== 'run') continue;
      const { runtime } = admission;
      const deps = {
        db: scan.db,
        outputs: scan.outputs,
        logger: scan.logger,
        now: scan.now,
        packs: runtime.packs,
        config: runtime.config,
        limits: runtime.limits,
      };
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
      scan.logger.error(
        { err: error, projectId: project.id },
        'Spike check failed for this project; other projects continue',
      );
      retry ??= new Error('Spike check failed', { cause: error });
    }
  }
  if (retry !== null) throw retry;
  return outcome;
}
