import { cn } from 'cn';
import Link from 'next/link';

import { SETTINGS_TAB_IDS, SETTINGS_TAB_NAMES } from '../../lib/constants.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type { SettingsTab } from '../../lib/types.ts';

export function SettingsTabs({
  projectId,
  tab,
}: {
  projectId: string;
  tab: SettingsTab;
}) {
  return (
    <nav
      aria-label="Settings sections"
      className="mb-[27px] flex gap-[22px] overflow-x-auto border-b"
    >
      {SETTINGS_TAB_IDS.map((id) => (
        <Link
          key={id}
          href={settingsUrl(projectId, id)}
          aria-current={id === tab ? 'page' : undefined}
          className={cn(
            'py-2.5 text-xs whitespace-nowrap',
            id === tab
              ? 'border-b-2 border-brand font-semibold text-ink'
              : 'text-brand',
          )}
        >
          {SETTINGS_TAB_NAMES[id]}
        </Link>
      ))}
    </nav>
  );
}
