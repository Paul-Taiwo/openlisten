import { ROUTES_NOTICES } from '../../lib/constants.ts';
import type { RouteRepair, RoutesBlocked } from '../../lib/types.ts';
import { RouteRepairLinks } from './RouteRepairLinks.tsx';

export function RoutesNotice({
  blocked,
  repairs,
}: {
  blocked: RoutesBlocked | null;
  repairs: RouteRepair[];
}) {
  if (blocked === null) return null;
  const notice = ROUTES_NOTICES[blocked];
  return (
    <div role="status" className="mb-5 rounded-md bg-fill p-4">
      <b className="font-medium">{notice.title}</b>
      <p className="mt-1 text-muted-foreground">{notice.body}</p>
      <RouteRepairLinks repairs={repairs} />
    </div>
  );
}
