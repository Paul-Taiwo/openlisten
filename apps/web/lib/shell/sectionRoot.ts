import { ACCOUNT_PATH, HOME_PATH, NAV_ITEMS } from '../constants.ts';

export function sectionRoot(pathname: string): string {
  const item = NAV_ITEMS.find(
    ({ href }) =>
      href !== HOME_PATH &&
      (pathname === href || pathname.startsWith(`${href}/`)),
  );
  if (item !== undefined) return item.href;
  return pathname === ACCOUNT_PATH ? ACCOUNT_PATH : HOME_PATH;
}
