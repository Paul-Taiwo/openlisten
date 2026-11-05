import Link from 'next/link';

import { actionHeading } from '../../lib/briefs/actionHeading.ts';
import { briefDay } from '../../lib/briefs/briefDay.ts';
import { labelName } from '../../lib/feed/labelName.ts';
import { feedUrl } from '../../lib/feed/feedUrl.ts';
import { plural } from '../../lib/format/plural.ts';
import { BRIEF_OVERFLOW_COPY, SPIKE_COPY } from '../../lib/constants.ts';
import type { BriefSchedule } from '@openlisten/core';

import type { BriefEntry } from '../../lib/types.ts';
import { StateIllustration } from '../StateIllustration.tsx';
import { Icon } from '../Icon.tsx';

export function BriefView({
  entry,
  schedule,
  permalink,
}: {
  entry: BriefEntry;
  schedule: BriefSchedule | null;
  permalink: string | null;
}) {
  const { brief } = entry;
  const withAi = brief.overview !== null;
  const quietDay = brief.quiet && brief.pileOns.length === 0;
  let badge = 'Daily brief';
  if (quietDay) badge = 'Quiet day';
  else if (brief.quiet) badge = SPIKE_COPY.title;
  else if (!withAi) badge = 'Built without AI';
  return (
    <article className="w-full max-w-(--reading-width) rounded-lg bg-paper p-8 max-sm:p-4 dark:border">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg leading-[1.4] font-semibold max-sm:text-[18px]">
          {briefDay(entry.date)}
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {permalink === null ? null : (
            <Link
              href={permalink}
              className="flex items-center gap-1 text-xs font-medium text-brand"
            >
              Open full brief
              <Icon name="arrow-right" className="size-3" />
            </Link>
          )}
          <span className="rounded-sm bg-fill px-2 py-1 text-xs leading-[1.4] font-medium text-brand">
            {badge}
          </span>
        </div>
      </div>
      <p className="mt-2.5 mb-[27px] text-xs text-muted-foreground">
        Previous 24 hours ·{' '}
        {schedule === null ? null : `${schedule.timezone} · `}
        {String(brief.mentionsSeen)} found
        {brief.quiet ? null : ` · ${String(brief.relevantCount)} relevant`}
      </p>
      {brief.pileOns.map((pileOn) => (
        <p
          key={`${pileOn.detectedAt.toISOString()}-${String(pileOn.mentions)}`}
          className="mb-6 flex flex-wrap items-center gap-2 rounded-md border border-(--spike-line) bg-(--spike-bg) px-3 py-2 text-(--spike-ink)"
        >
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-(--spike-dot)"
          />
          <span className="font-semibold">{SPIKE_COPY.title}</span>
          <span>
            {SPIKE_COPY.summary(
              pileOn.mentions,
              pileOn.authors,
              pileOn.windowMinutes,
            )}
            {pileOn.founderTags > 0
              ? ` · ${SPIKE_COPY.founders(pileOn.founderTags)}`
              : null}
          </span>
        </p>
      ))}
      {brief.quiet && !quietDay ? (
        <p>
          No new relevant mentions were ready for this brief.{' '}
          <Link
            href={feedUrl({ project: brief.project.id })}
            className="font-medium text-brand"
          >
            View mentions
          </Link>
        </p>
      ) : null}
      {quietDay ? (
        <div className="flex min-h-[300px] flex-col items-center justify-center text-center">
          <StateIllustration name="caught-up" centered />
          <h2 className="text-lg leading-[1.4] font-semibold max-sm:text-[18px]">
            A quiet day for {brief.project.name}
          </h2>
          <p className="mt-3 mb-2 text-lg leading-[1.6]">
            No new relevant mentions were ready for this brief.
          </p>
          <p className="text-muted-foreground">
            You can keep reviewing conversations in your inbox.
            {schedule === null
              ? null
              : ` Briefs are written daily at ${schedule.time} ${schedule.timezone}.`}
          </p>
          <Link
            href={feedUrl({ project: brief.project.id })}
            className="mt-2 inline-flex h-7 items-center font-medium text-brand"
          >
            View mentions
          </Link>
        </div>
      ) : brief.quiet ? null : (
        <>
          {withAi ? (
            <>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="rounded-sm bg-fill px-1 py-px text-ink">
                  AI
                </span>
                Summary
              </div>
              <p className="mt-3 mb-6 max-w-[504px] text-lg leading-[1.6]">
                {brief.overview}
              </p>
            </>
          ) : (
            <p className="mb-6 text-muted-foreground">
              Built from relevance and recency. No AI framing was added.
            </p>
          )}
          {brief.actions.length === 0 ? null : (
            <>
              <h2 className="text-lg leading-[1.4] font-semibold max-sm:text-[18px]">
                {actionHeading(brief.actions.length)}
              </h2>
              <ol className="mt-3 mb-8">
                {brief.actions.map(({ mention, reason }, index) => (
                  <li
                    key={mention.id}
                    className="grid grid-cols-[24px_minmax(0,1fr)] gap-3 border-b py-4 max-sm:grid-cols-[18px_minmax(0,1fr)] max-sm:gap-2"
                  >
                    <span className="font-medium text-brand">
                      {String(index + 1)}
                    </span>
                    <div className="min-w-0 break-words">
                      <b className="font-bold max-sm:text-base">
                        {mention.summary ?? mention.text}
                      </b>
                      {reason === null ? null : (
                        <p className="my-2 leading-[1.6] text-muted-foreground">
                          {withAi ? `AI summary: ${reason}` : reason}
                        </p>
                      )}
                      <Link
                        href={feedUrl({
                          project: brief.project.id,
                          status: 'all',
                          mention: mention.id,
                        })}
                        className="inline-flex h-7 items-center font-medium text-brand"
                      >
                        Review mention
                      </Link>
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}
          {brief.groups.length === 0 ? null : (
            <>
              <h2 className="text-lg leading-[1.4] font-semibold max-sm:text-[18px]">
                By label
              </h2>
              {brief.groups.map((group) => {
                const [first] = group.mentions;
                const parent =
                  first === undefined || first.parentLabel === group.label
                    ? null
                    : labelName(first.parentLabel);
                const count = plural(
                  group.mentions.length,
                  'mention',
                  'mentions',
                );
                return (
                  <section key={group.label} className="border-t py-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h3 className="text-base leading-[1.4] font-medium">
                        {parent === null
                          ? labelName(group.label)
                          : `${parent} · ${labelName(group.label)}`}
                      </h3>
                      <span className="rounded-sm bg-fill px-2 py-1 text-xs leading-[1.4] font-medium">
                        {count}
                      </span>
                    </div>
                    {group.summary === null ? null : (
                      <p className="my-2 leading-[1.6] text-muted-foreground">
                        AI summary: {group.summary}
                      </p>
                    )}
                    <Link
                      href={feedUrl({
                        project: brief.project.id,
                        status: 'all',
                        label: group.label,
                      })}
                      className="inline-flex h-7 items-center font-medium text-brand"
                    >
                      Open {count}
                    </Link>
                  </section>
                );
              })}
            </>
          )}
          {brief.overflow.length === 0 ? null : (
            <p className="border-t pt-6 text-muted-foreground">
              {BRIEF_OVERFLOW_COPY.intro(
                brief.overflow.reduce((sum, item) => sum + item.count, 0),
              )}{' '}
              {brief.overflow.map((item, index) => (
                <span key={item.label}>
                  {index === 0 ? null : ' · '}
                  <Link
                    href={feedUrl({
                      project: brief.project.id,
                      label: item.label,
                    })}
                    className="font-medium text-brand"
                  >
                    {labelName(item.label)} {String(item.count)}
                  </Link>
                </span>
              ))}
            </p>
          )}
        </>
      )}
    </article>
  );
}
