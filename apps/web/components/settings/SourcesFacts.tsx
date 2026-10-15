import { FREE_SOURCES, KEYED_SOURCES } from '../../lib/constants.ts';
import { keyStatus } from '../../lib/settings/keyStatus.ts';
import { sourceState } from '../../lib/settings/sourceState.ts';
import type { ListenSourceType, MemberSourcesData } from '../../lib/types.ts';
import { MemberNotice } from './MemberNotice.tsx';
import { SourceRow } from './SourceRow.tsx';

export function SourcesFacts({ data }: { data: MemberSourcesData }) {
  const state = (type: ListenSourceType) => sourceState(data.listen[type]);
  return (
    <div className="max-w-[760px]">
      <MemberNotice status={data.status} />
      <p className="settings-lead mb-2">
        Choose what {data.projectName} listens to.
      </p>
      <p className="mb-2 text-xs text-muted-foreground">
        Keys are managed by workspace admins.
      </p>
      <SourceRow
        type="x"
        detail={
          data.listen.x
            ? `Every ${String(data.xPollIntervalMinutes)} minutes · paid`
            : 'Off'
        }
        status={keyStatus('x', data.ready.x)}
        ready={data.ready.x}
      />
      {[...KEYED_SOURCES, ...FREE_SOURCES].map((type) => (
        <SourceRow
          key={type}
          type={type}
          detail={state(type)}
          status={keyStatus(type, data.ready[type])}
          ready={data.ready[type]}
        />
      ))}
      <SourceRow
        type="rss"
        detail={
          data.rss.length === 0
            ? 'No feeds'
            : data.rss
                .map((feed) => `${feed.url}${feed.on ? '' : ' (off)'}`)
                .join(', ')
        }
        status={keyStatus('rss', true)}
        ready
      />
    </div>
  );
}
