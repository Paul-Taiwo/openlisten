import 'server-only';

import { schema } from '@openlisten/core';
import { spikeAlertSchema } from '@openlisten/outputs';
import { and, desc, eq, gt, lte } from 'drizzle-orm';

import { SPIKE_ALERT_UNREADABLE, SPIKE_TOP_POSTS } from '../../constants.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import type { OpenSpike } from '../../types.ts';

const { spikes } = schema;

export async function getOpenSpike(
  projectId: string,
  now: Date,
): Promise<OpenSpike | null> {
  const [row] = await serverDb()
    .select({
      id: spikes.id,
      detectedAt: spikes.detectedAt,
      alert: spikes.alert,
    })
    .from(spikes)
    .where(
      and(
        eq(spikes.projectId, projectId),
        lte(spikes.detectedAt, now),
        gt(spikes.cooldownUntil, now),
      ),
    )
    .orderBy(desc(spikes.detectedAt), desc(spikes.id))
    .limit(1);
  if (row === undefined) return null;
  const parsed = spikeAlertSchema.safeParse(row.alert);
  if (
    !parsed.success ||
    parsed.data.project.id !== projectId ||
    parsed.data.detectedAt.getTime() !== row.detectedAt.getTime()
  ) {
    serverLogger().error(
      { spikeId: row.id, projectId },
      SPIKE_ALERT_UNREADABLE,
    );
    return null;
  }
  const {
    windowMinutes,
    mentions,
    authors,
    founderTags,
    labelCounts,
    topPosts,
  } = parsed.data;
  return {
    id: row.id,
    detectedAt: row.detectedAt.toISOString(),
    windowMinutes,
    mentions,
    authors,
    founderTags,
    labelCounts,
    topPosts: topPosts.slice(0, SPIKE_TOP_POSTS).map((post) => ({
      url: post.url,
      sourceType: post.sourceType,
      author: post.author,
      text: post.summary ?? post.text,
    })),
  };
}
