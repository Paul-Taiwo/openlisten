'use client';

import { cn } from 'cn';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import {
  PROJECT_SETTINGS_SECTIONS,
  SELECT_CLASS,
  SETTINGS_SECTION_IDS,
  SETTINGS_SECTION_NAMES,
  WORKSPACE_SETTINGS_SECTIONS,
} from '../../lib/constants.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type { SettingsSection } from '../../lib/types.ts';

export function SettingsNav({
  projectId,
  projectName,
  workspaceName,
  workspaceSections,
  current,
}: {
  projectId: string;
  projectName: string;
  workspaceName: string;
  workspaceSections: boolean;
  current: SettingsSection;
}) {
  const router = useRouter();
  const groups = [
    {
      title: 'This project',
      scope: projectName,
      items: PROJECT_SETTINGS_SECTIONS,
    },
    ...(workspaceSections
      ? [
          {
            title: 'Workspace',
            scope: workspaceName,
            items: WORKSPACE_SETTINGS_SECTIONS,
          },
        ]
      : []),
  ];
  return (
    <>
      <nav
        aria-label="Settings sections"
        className="sticky top-6 hidden gap-[22px] self-start wide:grid"
      >
        {groups.map(({ title, scope, items }) => (
          <div key={title} className="grid gap-0.5">
            <p className="truncate px-2.5 pb-1.5 text-xs font-semibold text-ink">
              {title} <span className="text-muted-foreground">· {scope}</span>
            </p>
            {items.map((id) => (
              <Link
                key={id}
                href={settingsUrl(projectId, id)}
                aria-current={id === current ? 'page' : undefined}
                className={cn(
                  'flex min-h-9 items-center rounded-md px-2.5 py-[7px] text-muted-foreground hover:bg-hover',
                  id === current && 'bg-nav-current font-semibold text-ink',
                )}
              >
                {SETTINGS_SECTION_NAMES[id]}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <label className="grid gap-1.5 text-xs text-muted-foreground wide:hidden">
        Section
        <select
          value={current}
          onChange={(event) => {
            const next = SETTINGS_SECTION_IDS.find(
              (id) => id === event.target.value,
            );
            if (next !== undefined) router.push(settingsUrl(projectId, next));
          }}
          className={cn(SELECT_CLASS, 'h-11 text-base text-ink')}
        >
          {groups.map(({ title, scope, items }) => (
            <optgroup key={title} label={`${title} · ${scope}`}>
              {items.map((id) => (
                <option key={id} value={id}>
                  {SETTINGS_SECTION_NAMES[id]}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
    </>
  );
}
