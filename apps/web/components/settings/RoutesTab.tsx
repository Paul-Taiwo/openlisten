import Link from 'next/link';

import {
  CONNECT_RESULT_NOTICES,
  CONNECTION_HEALTH,
  OAUTH_PROVIDER_NAMES,
  REMOVAL_NOTICES,
} from '../../lib/constants.ts';
import { adminUrl } from '../../lib/admin/adminUrl.ts';
import { routeSummary } from '../../lib/routes/routeSummary.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type { ConnectionView, RoutesData } from '../../lib/types.ts';
import { RoutesNotice } from '../setup/RoutesNotice.tsx';
import { StateIllustration } from '../StateIllustration.tsx';
import { Button } from '../ui/button.tsx';
import { CleanupList } from './CleanupList.tsx';
import { DestinationCards } from './DestinationCards.tsx';

function healthLine(connection: ConnectionView): string {
  if (connection.health !== 'connected')
    return CONNECTION_HEALTH[connection.health];
  const where = [connection.account, connection.target]
    .filter((part) => part !== '')
    .join(' · ');
  return `${CONNECTION_HEALTH.connected} ${OAUTH_PROVIDER_NAMES[connection.provider]}${where === '' ? '' : ` · ${where}`}`;
}

export function RoutesTab({
  projectId,
  editable,
  data,
  connect,
  removed,
}: {
  projectId: string;
  editable: boolean;
  data: RoutesData;
  connect?: keyof typeof CONNECT_RESULT_NOTICES;
  removed?: keyof typeof REMOVAL_NOTICES;
}) {
  const canSave = editable && data.canSave;
  const canRemove = editable && data.canRemove;
  const notice =
    connect === undefined
      ? removed === undefined
        ? null
        : REMOVAL_NOTICES[removed]
      : CONNECT_RESULT_NOTICES[connect];
  return (
    <section className="max-w-[760px]">
      <p className="settings-lead">
        Choose where matching mentions go. Each destination has its own filters
        for labels, relevance and sources.
      </p>
      {notice === null ? null : (
        <p role="status" className="mb-5 rounded-md bg-fill p-4">
          {notice}
        </p>
      )}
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
            const { connection } = route;
            return (
              <li key={route.id} className="setting-row">
                <div className="min-w-0">
                  <b className="font-semibold">{summary.title}</b>
                  {connection === null ? null : (
                    <p
                      className={
                        connection.health === 'connected'
                          ? 'mt-[5px] text-xs break-words text-brand'
                          : 'mt-[5px] text-xs break-words text-(--warning)'
                      }
                    >
                      {healthLine(connection)}
                    </p>
                  )}
                  <p className="setting-detail">{summary.detail}</p>
                  <p className="setting-detail">{route.activity}</p>
                  {connection?.health === 'paused-app' && data.superAdmin ? (
                    <Link
                      href={adminUrl('connected-apps')}
                      className="mt-1 inline-block text-xs font-medium text-brand underline underline-offset-2"
                    >
                      Review {OAUTH_PROVIDER_NAMES[connection.provider]} app
                    </Link>
                  ) : null}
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
        <div className={data.routes.length === 0 ? 'mt-2' : 'mt-8'}>
          {data.routes.length === 0 ? null : (
            <h2 className="settings-heading">Add another destination</h2>
          )}
          <DestinationCards
            projectId={projectId}
            cards={data.connect}
            superAdmin={data.superAdmin}
          />
        </div>
      ) : null}
      <CleanupList
        items={data.cleanup}
        next={data.cleanupNext}
        olderUrl={(cursor) =>
          `${settingsUrl(projectId, 'routes')}&cleanupBefore=${String(cursor.createdAt.getTime())}_${cursor.id}`
        }
      />
    </section>
  );
}
