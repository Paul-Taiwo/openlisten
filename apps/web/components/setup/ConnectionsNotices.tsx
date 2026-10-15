import type { ConnectionsData } from '../../lib/types.ts';
import { RouteRepairLinks } from './RouteRepairLinks.tsx';
import { SettingsRecovery } from './SettingsRecovery.tsx';

export function ConnectionsNotices({
  data,
  sourcesBelow = true,
}: {
  data: ConnectionsData;
  sourcesBelow?: boolean;
}) {
  const free = sourcesBelow
    ? ' You can still choose the free sources below.'
    : '';
  if (data.status === 'unreadable')
    return <SettingsRecovery projectId={data.projectId} />;
  if (data.status === 'locked')
    return (
      <div role="status" className="mb-5 rounded-md bg-fill p-4">
        <b className="font-medium">Saved keys are locked</b>
        <p className="mt-1 text-muted-foreground">
          Keys were saved with an ENCRYPTION_KEY that isn’t set now. Set the
          same ENCRYPTION_KEY in .env and restart. Polling, classification and
          alerts are paused until then.{free}
        </p>
      </div>
    );
  if (data.status === 'env-invalid')
    return (
      <div role="status" className="mb-5 rounded-md bg-fill p-4">
        <b className="font-medium">Some .env settings aren’t valid</b>
        <p className="mt-1 text-muted-foreground">
          Check {data.problems.join(', ')} in .env and restart, or save a
          working value here. Polling, classification and alerts are paused
          until then.
        </p>
      </div>
    );
  if (data.status === 'routes-unreadable')
    return (
      <div role="status" className="mb-5 rounded-md bg-fill p-4">
        <b className="font-medium">A saved route can’t be read</b>
        <p className="mt-1 text-muted-foreground">
          Remove it in the routes of the project it belongs to. Polling,
          classification and alerts are paused until then.
        </p>
        <RouteRepairLinks repairs={data.routeRepairs} />
      </div>
    );
  if (data.status === 'suspended')
    return (
      <div role="status" className="mb-5 rounded-md bg-fill p-4">
        <b className="font-medium">This workspace is suspended</b>
        <p className="mt-1 text-muted-foreground">
          Polling, classification and alerts are stopped. Ask whoever runs this
          Openlisten instance to resume it.
        </p>
      </div>
    );
  if (data.status === 'no-key')
    return (
      <div role="status" className="mb-5 rounded-md bg-fill p-4">
        <b className="font-medium">Keys can’t be saved here yet</b>
        <p className="mt-1 text-muted-foreground">
          Set ENCRYPTION_KEY in .env and restart. Until then, Openlisten uses
          the keys in .env.{free}
        </p>
      </div>
    );
  return null;
}
