'use client';

import { useId, useState } from 'react';

import { SPIKE_COPY, SPIKE_TOP_LABELS } from '../../lib/constants.ts';
import { labelName } from '../../lib/feed/labelName.ts';
import type { SpikeBannerProps } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';

export function SpikeBanner({ spike }: SpikeBannerProps) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const labels = [...spike.labelCounts]
    .sort((left, right) => right.count - left.count)
    .slice(0, SPIKE_TOP_LABELS);
  return (
    <section
      aria-label={SPIKE_COPY.title}
      className="border-b border-(--spike-line) bg-(--spike-bg) text-sm text-(--spike-ink)"
    >
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 px-6 py-2 max-sm:px-4">
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-full bg-(--spike-dot)"
        />
        <span className="font-semibold">{SPIKE_COPY.title}</span>
        <span>
          {SPIKE_COPY.summary(
            spike.mentions,
            spike.authors,
            spike.windowMinutes,
          )}
        </span>
        {spike.founderTags > 0 ? (
          <span>· {SPIKE_COPY.founders(spike.founderTags)}</span>
        ) : null}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          className="ml-auto inline-flex items-center gap-1 rounded-sm max-sm:min-h-11 font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-(--focus)"
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? SPIKE_COPY.hide : SPIKE_COPY.review}
          <Icon name="caret-down" className={open ? 'rotate-180' : undefined} />
        </button>
      </div>
      <div
        id={panel}
        hidden={!open}
        className="grid gap-3 border-t border-(--spike-line) px-6 py-3 max-sm:px-4"
      >
        {labels.length > 0 ? (
          <p>
            <span className="font-medium">{SPIKE_COPY.labels}: </span>
            {labels
              .map(({ label, count }) => `${labelName(label)} ${String(count)}`)
              .join(', ')}
          </p>
        ) : null}
        {spike.topPosts.length > 0 ? (
          <div>
            <p className="font-medium">{SPIKE_COPY.posts}</p>
            <ul className="mt-1 grid gap-2">
              {spike.topPosts.map((post) => (
                <li key={post.url} className="break-words">
                  <span className="font-medium">
                    {post.author ?? post.sourceType}
                  </span>
                  : {post.text}{' '}
                  <a
                    href={post.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="underline underline-offset-2"
                  >
                    {SPIKE_COPY.open}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
