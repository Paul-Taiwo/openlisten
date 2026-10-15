import type { Theme } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { MobileMenu } from './MobileMenu.tsx';
import { NavLinks } from './NavLinks.tsx';

export function BottomTabs({
  theme,
  suggestionCount,
}: {
  theme: Theme;
  suggestionCount: number;
}) {
  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 flex h-(--mobile-nav-height) justify-around border-t bg-paper px-1.5 pt-2 pb-[env(safe-area-inset-bottom)] sm:hidden"
    >
      <NavLinks variant="tabs" suggestionCount={suggestionCount} />
      <MobileMenu
        theme={theme}
        suggestionCount={suggestionCount}
        trigger={
          <button
            type="button"
            className="flex flex-col items-center justify-center gap-1 rounded-md p-[5px] text-xs font-medium text-nav-muted"
          >
            <Icon name="list" />
            More
          </button>
        }
      />
    </nav>
  );
}
