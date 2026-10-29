import { cn } from 'cn';
import Link from 'next/link';
import { Fragment } from 'react';

import { briefDay } from '../../lib/briefs/briefDay.ts';
import { briefHistoryUrl } from '../../lib/briefs/briefHistoryUrl.ts';
import { briefPermalink } from '../../lib/briefs/briefPermalink.ts';
import { plural } from '../../lib/format/plural.ts';
import type { BriefEntry } from '../../lib/types.ts';

export function BriefList({
  projectId,
  entries,
  selected,
  briefTime,
}: {
  projectId: string;
  entries: BriefEntry[];
  selected: string;
  briefTime: string | null;
}) {
  return (
    <nav
      aria-label="Brief history"
      className="flex gap-1 overflow-x-auto sm:grid sm:content-start"
    >
      {entries.map((entry) => {
        const current = entry.date === selected;
        const label = (
          <>
            <b className="font-bold">{briefDay(entry.date)}</b>
            <span
              className={cn('text-xs', !current && 'text-muted-foreground')}
            >
              {entry.brief.quiet && entry.brief.pileOns.length === 0
                ? 'Quiet day'
                : plural(
                    entry.brief.relevantCount,
                    'relevant mention',
                    'relevant mentions',
                  )}
              {briefTime === null ? null : ` · ${briefTime}`}
            </span>
          </>
        );
        const style = cn(
          'shrink-0 flex-col gap-1 rounded-md p-3 font-medium hover:bg-hover max-sm:w-[145px]',
          current && 'bg-fill hover:bg-fill',
        );
        return (
          <Fragment key={entry.date}>
            <Link
              href={briefHistoryUrl(projectId, entry.date)}
              aria-current={current ? 'page' : undefined}
              className={cn(style, 'hidden sm:flex')}
            >
              {label}
            </Link>
            <Link
              href={briefPermalink(projectId, entry.date)}
              className={cn(style, 'flex sm:hidden')}
            >
              {label}
            </Link>
          </Fragment>
        );
      })}
    </nav>
  );
}
