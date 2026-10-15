import type { ConnectionsData } from '../../lib/types.ts';
import { SettingsRecovery } from './SettingsRecovery.tsx';

export function ConnectionsNotices({ data }: { data: ConnectionsData }) {
  if (data.status === 'unreadable') return <SettingsRecovery />;
  if (data.status === 'locked')
    return (
      <div role="status" className="mb-5 rounded-md bg-fill p-4">
        <b className="font-medium">Saved keys are locked</b>
        <p className="mt-1 text-muted-foreground">
          Keys were saved with an ENCRYPTION_KEY that isn’t set now. Set the
          same ENCRYPTION_KEY in .env and restart. Polling, classification and
          alerts are paused until then. You can still choose the free sources
          below.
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
  if (data.status === 'no-key')
    return (
      <div role="status" className="mb-5 rounded-md bg-fill p-4">
        <b className="font-medium">Keys can’t be saved here yet</b>
        <p className="mt-1 text-muted-foreground">
          Set ENCRYPTION_KEY in .env and restart. Until then, Openlisten uses
          the keys in .env. You can still choose the free sources below.
        </p>
      </div>
    );
  return null;
}
