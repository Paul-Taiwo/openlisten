'use client';

import { cn } from 'cn';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import {
  INSTANCE_SECTION_NAMES,
  INSTANCE_SECTIONS,
  SELECT_CLASS,
} from '../../lib/constants.ts';
import { instanceUrl } from '../../lib/instance/instanceUrl.ts';
import type { InstanceSection } from '../../lib/types.ts';

export function InstanceNav({ current }: { current: InstanceSection }) {
  const router = useRouter();
  return (
    <>
      <nav
        aria-label="Instance sections"
        className="sticky top-6 hidden gap-0.5 self-start wide:grid"
      >
        <p className="truncate px-2.5 pb-1.5 text-xs font-semibold text-ink">
          Instance{' '}
          <span className="text-muted-foreground">· operator only</span>
        </p>
        {INSTANCE_SECTIONS.map((id) => (
          <Link
            key={id}
            href={instanceUrl(id)}
            aria-current={id === current ? 'page' : undefined}
            className={cn(
              'flex min-h-9 items-center rounded-md px-2.5 py-[7px] text-muted-foreground hover:bg-hover',
              id === current && 'bg-nav-current font-semibold text-ink',
            )}
          >
            {INSTANCE_SECTION_NAMES[id]}
          </Link>
        ))}
      </nav>
      <label className="grid gap-1.5 text-xs text-muted-foreground wide:hidden">
        Section
        <select
          value={current}
          onChange={(event) => {
            const next = INSTANCE_SECTIONS.find(
              (id) => id === event.target.value,
            );
            if (next !== undefined) router.push(instanceUrl(next));
          }}
          className={cn(SELECT_CLASS, 'h-11 text-base text-ink')}
        >
          {INSTANCE_SECTIONS.map((id) => (
            <option key={id} value={id}>
              {INSTANCE_SECTION_NAMES[id]}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
