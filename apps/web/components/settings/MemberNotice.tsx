import { MEMBER_NOTICES } from '../../lib/constants.ts';
import type { ConnectionsStatus } from '../../lib/types.ts';

export function MemberNotice({ status }: { status: ConnectionsStatus }) {
  if (status === 'ok' || status === 'no-key') return null;
  const notice = MEMBER_NOTICES[status];
  return (
    <div role="status" className="mb-5 rounded-md bg-fill p-4">
      <b className="font-medium">{notice.title}</b>
      <p className="mt-1 text-muted-foreground">{notice.body}</p>
    </div>
  );
}
