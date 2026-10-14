import Link from 'next/link';

import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { Icon } from '../Icon.tsx';

export function SettingsPausedNotice({ draftId }: { draftId: string | null }) {
  return (
    <div
      role="status"
      className="mb-6 flex gap-3 rounded-lg bg-paper p-4 text-sm dark:border"
    >
      <Icon name="warning" className="mt-0.5 text-danger" />
      <div>
        <b className="font-semibold">Listening is paused</b>
        <p className="mt-1 text-muted-foreground">
          Saved keys or settings can’t be used right now, so polling,
          classification and alerts are paused. Recorded spend below is still
          accurate.
        </p>
        {draftId === null ? (
          <p className="mt-1 text-muted-foreground">
            Check ENCRYPTION_KEY and the other settings in .env, then restart.
          </p>
        ) : (
          <Link
            href={setupUrl(draftId, 'connections')}
            className="mt-2 inline-flex h-7 items-center font-medium text-brand"
          >
            Open Connections
          </Link>
        )}
      </div>
    </div>
  );
}
