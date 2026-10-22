import Link from 'next/link';

import { routeSummary } from '../../lib/routes/routeSummary.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type { RoutesData } from '../../lib/types.ts';
import { StateIllustration } from '../StateIllustration.tsx';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import { RoutesNotice } from '../setup/RoutesNotice.tsx';

export function RoutesTab({
  projectId,
  editable,
  data,
}: {
  projectId: string;
  editable: boolean;
  data: RoutesData;
}) {
  const canSave = editable && data.canSave;
  const canRemove = editable && data.canRemove;
  return (
    <section className="max-w-[760px]">
      <p className="settings-lead">
        Send mentions by label, relevance and source. Daily briefs are
        selectable per route.
      </p>
      <RoutesNotice
        blocked={data.blocked}
        repairs={editable ? data.routeRepairs : []}
      />
      {data.routes.length === 0 ? (
        <div className="flex min-h-[300px] flex-col items-center justify-center text-center">
          <StateIllustration name="connect-source" centered />
          <h2 className="settings-heading">Add your first destination</h2>
          <p className="max-w-[52ch] text-muted-foreground">
            Send matching mentions to Slack, Discord, Linear or a webhook. You
            can also keep using the feed without adding a destination.
          </p>
        </div>
      ) : (
        <ul>
          {data.routes.map((route) => {
            const summary = routeSummary(route, data.labels);
            return (
              <li key={route.id} className="setting-row">
                <div>
                  <b className="font-semibold">{summary.title}</b>
                  <p className="setting-detail">{summary.detail}</p>
                </div>
                {canRemove ? (
                  <Button
                    asChild
                    variant="outline"
                    className="h-8 px-2.5 font-semibold max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
                  >
                    <Link href={settingsUrl(projectId, 'route', route.id)}>
                      {canSave ? 'Edit' : 'Remove'}
                    </Link>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {canSave ? (
        <Button
          asChild
          variant="outline"
          className="mt-5 h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
        >
          <Link href={settingsUrl(projectId, 'route')}>
            <Icon name="plus" className="size-4" />
            Add route
          </Link>
        </Button>
      ) : null}
    </section>
  );
}
