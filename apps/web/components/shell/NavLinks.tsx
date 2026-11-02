'use client';

import { cn } from 'cn';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { HOME_PATH, NAV_ITEMS, SUGGESTIONS_PATH } from '../../lib/constants.ts';
import { Icon } from '../Icon.tsx';

const variants = {
  rail: {
    list: 'grid gap-1',
    link: 'flex h-9 items-center gap-2 rounded-md px-3 py-2 text-nav-muted hover:bg-hover',
    current: 'bg-nav-current font-medium text-nav-text hover:bg-nav-current',
    icon: true,
    tabsOnly: false,
  },
  drawer: {
    list: 'grid gap-[5px]',
    link: 'flex h-9 items-center rounded-md px-3 py-2 text-nav-muted hover:bg-hover',
    current: '',
    icon: false,
    tabsOnly: false,
  },
  tabs: {
    tabsOnly: true,
    list: 'contents',
    link: 'flex flex-col items-center justify-center gap-1 rounded-md p-[5px] text-xs text-nav-muted',
    current: 'bg-nav-current font-semibold text-nav-text',
    icon: true,
  },
};

export function NavLinks({
  variant,
  suggestionCount,
  onNavigate,
}: {
  variant: keyof typeof variants;
  suggestionCount: number;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const style = variants[variant];
  return (
    <div className={style.list}>
      {NAV_ITEMS.filter((item) => item.tab || !style.tabsOnly).map((item) => {
        const current =
          pathname === item.href ||
          (item.href !== HOME_PATH && pathname.startsWith(`${item.href}/`));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={current ? 'page' : undefined}
            onClick={onNavigate}
            className={cn(style.link, current && style.current)}
          >
            {style.icon ? <Icon name={item.icon} /> : null}
            {item.label}
            {item.href === SUGGESTIONS_PATH &&
            !style.tabsOnly &&
            suggestionCount > 0 ? (
              <span className="ml-auto text-xs text-nav-muted">
                {suggestionCount}
              </span>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
