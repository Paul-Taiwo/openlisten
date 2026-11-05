import { BRIEF_MAX_ACTIONS } from '@openlisten/core';
import type { BriefDraft } from '@openlisten/llm';
import type { AlertProject, Brief, BriefPileOn } from '@openlisten/outputs';

import type { BriefMentions, BriefPeriod } from '../types.ts';

export function composeBrief(
  project: AlertProject,
  period: BriefPeriod,
  gathered: BriefMentions,
  draft: BriefDraft | null,
  pileOns: BriefPileOn[],
  appUrl: string,
): Brief {
  const byLabel = new Map<string, Brief['groups'][number]['mentions']>();
  for (const mention of gathered.mentions) {
    byLabel.set(mention.label, [
      ...(byLabel.get(mention.label) ?? []),
      mention,
    ]);
  }
  const byId = new Map(
    gathered.mentions.map((mention) => [mention.id, mention]),
  );
  const chosen = new Map<string, Brief['actions'][number]>();
  for (const { mentionId, reason } of draft === null ? [] : draft.actions) {
    const mention = byId.get(mentionId);
    if (mention !== undefined && !chosen.has(mentionId)) {
      chosen.set(mentionId, { mention, reason });
    }
  }
  for (const mention of gathered.mentions) {
    if (chosen.size >= BRIEF_MAX_ACTIONS) break;
    if (!chosen.has(mention.id))
      chosen.set(mention.id, { mention, reason: null });
  }
  const actions = [...chosen.values()];
  return {
    project,
    date: period.date,
    periodStart: period.start,
    periodEnd: period.end,
    mentionsSeen: gathered.mentionsSeen,
    relevantCount: gathered.relevantCount,
    overview: draft === null ? null : draft.overview,
    groups: [...byLabel]
      .sort(
        ([a, left], [b, right]) =>
          right.length - left.length || a.localeCompare(b),
      )
      .map(([label, mentions]) => ({
        label,
        summary: draft === null ? null : (draft.groups.get(label) ?? null),
        mentions,
      })),
    actions,
    quiet: gathered.mentions.length === 0,
    pileOns,
    overflow: gathered.overflow,
    feedUrl:
      gathered.overflow.length === 0
        ? null
        : new URL(`/?project=${project.id}`, appUrl).toString(),
  };
}
