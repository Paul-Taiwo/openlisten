import Link from 'next/link';

import { HOME_PATH } from '../../lib/constants.ts';
import type { ShellIdentity } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { AccountMenu } from '../shell/AccountMenu.tsx';
import { ThemeToggle } from '../ThemeToggle.tsx';

export function InstanceBar({
  identity,
  role,
}: {
  identity: ShellIdentity;
  role: string;
}) {
  return (
    <header className="sticky top-0 z-30 flex items-center gap-4 border-b bg-paper px-4 py-3 sm:px-9 sm:py-3.5">
      <Link
        href={HOME_PATH}
        className="flex min-h-10 items-center gap-2 font-semibold text-ink"
      >
        <Icon name="arrow-left" />
        Back to Openlisten
      </Link>
      <div className="ml-auto flex items-center gap-1.5">
        <AccountMenu identity={identity} role={role} compact />
        <ThemeToggle />
      </div>
    </header>
  );
}
