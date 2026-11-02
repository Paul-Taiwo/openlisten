import { projectPacks, schema, type Project, capRule } from '@openlisten/core';
import type { SpikeAlert } from '@openlisten/outputs';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';

import { MS_PER_HOUR } from '../constants.ts';
import { lockProjectSpikes } from '../locks/lockProjectSpikes.ts';
import type { SpikeDeps, SpikeSettings } from '../types.ts';
import { founderHandles } from './founderHandles.ts';
import { measureSpike } from './measureSpike.ts';
import { planSurge } from './planSurge.ts';

const { routes, sources, spikeDeliveries, spikes } = schema;

export async function detectSpike(
  deps: SpikeDeps,
  project: Project,
  settings: SpikeSettings,
  at: Date,
  now: Date,
): Promise<boolean> {
  return deps.db.transaction(async (tx) => {
    await lockProjectSpikes(tx, project.id);
    const [latest] = await tx
      .select({
        detectedAt: spikes.detectedAt,
        cooldownUntil: spikes.cooldownUntil,
      })
      .from(spikes)
      .where(eq(spikes.projectId, project.id))
      .orderBy(desc(spikes.detectedAt))
      .limit(1);
    if (
      latest !== undefined &&
      (latest.detectedAt >= at || latest.cooldownUntil > at)
    )
      return false;
    const measure = await measureSpike(
      tx,
      project.id,
      settings,
      founderHandles(project.founderHandles, projectPacks(deps.packs, project)),
      at,
    );
    if (!measure.triggered) return false;
    const planned = await planSurge(
      deps.db,
      project.id,
      settings,
      capRule('x', deps.config, deps.limits),
      deps.config,
      at,
    );
    const { sourceIds } = planned;
    const until = planned.surge?.until ?? null;
    const surge = until !== null && until <= now ? null : planned.surge;
    const alert: SpikeAlert = {
      project: { id: project.id, name: project.name },
      detectedAt: at,
      windowMinutes: settings.windowMinutes,
      mentions: measure.mentions,
      authors: measure.authors,
      weightedCount: measure.weightedCount,
      baselinePerWindow: measure.baselinePerWindow,
      founderTags: measure.founderTags,
      labelCounts: measure.labelCounts,
      topPosts: measure.topPosts,
      surge,
    };
    const [spike] = await tx
      .insert(spikes)
      .values({
        projectId: project.id,
        detectedAt: at,
        cooldownUntil: new Date(
          at.getTime() + settings.surgeHours * MS_PER_HOUR,
        ),
        alert,
      })
      .returning({ id: spikes.id });
    if (spike === undefined) throw new Error('Spike was not saved');
    const chatRoutes = await tx
      .select({ id: routes.id })
      .from(routes)
      .where(
        and(eq(routes.projectId, project.id), ne(routes.outputType, 'linear')),
      );
    if (chatRoutes.length > 0) {
      await tx.insert(spikeDeliveries).values(
        chatRoutes.map((route) => ({
          spikeId: spike.id,
          routeId: route.id,
          status: 'pending' as const,
          attempts: 0,
          updatedAt: now,
        })),
      );
    }
    if (surge !== null && surge.until !== null) {
      await tx
        .update(sources)
        .set({ surgeUntil: surge.until })
        .where(inArray(sources.id, sourceIds));
    }
    deps.logger.warn(
      {
        projectId: project.id,
        mentions: measure.mentions,
        weightedCount: measure.weightedCount,
        baselinePerWindow: measure.baselinePerWindow,
        surgeHours: surge === null ? null : surge.grantedHours,
      },
      'Spike detected',
    );
    return true;
  });
}
