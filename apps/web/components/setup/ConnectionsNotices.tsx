import type { ConnectionsData } from '../../lib/types.ts';
import { RouteRepairLinks } from './RouteRepairLinks.tsx';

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
    return (
      <div role="alert" className="mb-5 rounded-md bg-fill p-4">
        <b className="font-medium">Settings need attention</b>
        <p className="mt-1 text-muted-foreground">
          Ask whoever runs this server to review the settings. Polling,
          classification and alerts are paused until this is fixed.
        </p>
      </div>
    );
  if (data.status === 'locked')
    return (
      <div role="status" className="mb-5 rounded-md bg-fill p-4">
        <b className="font-medium">Saved keys are locked</b>
        <p className="mt-1 text-muted-foreground">
          Ask whoever runs this server to restore the encryption key. Polling,
          classification and alerts are paused until then.{free}
        </p>
      </div>
    );
  if (data.status === 'import-required')
    return (
      <div role="status" className="mb-5 rounded-md bg-fill p-4">
        <b className="font-medium">Settings need an upgrade</b>
        <p className="mt-1 text-muted-foreground">
          Saving is paused until it’s finished.
        </p>
      </div>
    );
  if (data.status === 'routes-unreadable')
    return (
      <div role="status" className="mb-5 rounded-md bg-fill p-4">
        <b className="font-medium">A saved destination can’t be read</b>
        <p className="mt-1 text-muted-foreground">
          Remove it in the destinations of the project it belongs to. Polling,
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
          Set ENCRYPTION_KEY in .env and restart to save keys.{free}
        </p>
      </div>
    );
  return null;
}
