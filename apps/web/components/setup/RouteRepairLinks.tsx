import Link from 'next/link';

import type { RouteRepair } from '../../lib/types.ts';

export function RouteRepairLinks({ repairs }: { repairs: RouteRepair[] }) {
  if (repairs.length === 0) return null;
  return (
    <ul className="mt-2 grid gap-1">
      {repairs.map((repair) => (
        <li key={repair.url}>
          <Link href={repair.url} className="font-semibold">
            Open destinations in {repair.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}
