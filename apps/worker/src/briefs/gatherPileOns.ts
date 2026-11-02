import { schema, type Db, type Logger } from '@openlisten/core';
import { spikeAlertSchema, type BriefPileOn } from '@openlisten/outputs';
import { and, asc, eq, gt, lte } from 'drizzle-orm';

import { STORED_ALERT_INVALID } from '../constants.ts';
import type { BriefPeriod } from '../types.ts';

const { spikes } = schema;

export async function gatherPileOns(
  db: Db,
  logger: Logger,
  projectId: string,
  period: BriefPeriod,
): Promise<BriefPileOn[]> {
  const rows = await db
    .select({
      id: spikes.id,
      detectedAt: spikes.detectedAt,
      alert: spikes.alert,
    })
    .from(spikes)
    .where(
      and(
        eq(spikes.projectId, projectId),
        gt(spikes.detectedAt, period.start),
        lte(spikes.detectedAt, period.end),
      ),
    )
    .orderBy(asc(spikes.detectedAt), asc(spikes.id));
  return rows.flatMap(({ id, detectedAt, alert }) => {
    const parsed = spikeAlertSchema.safeParse(alert);
    if (
      !parsed.success ||
      parsed.data.project.id !== projectId ||
      parsed.data.detectedAt.getTime() !== detectedAt.getTime()
    ) {
      logger.error({ spikeId: id, projectId }, STORED_ALERT_INVALID);
      return [];
    }
    const { windowMinutes, mentions, authors, founderTags } = parsed.data;
    return [{ detectedAt, windowMinutes, mentions, authors, founderTags }];
  });
}
