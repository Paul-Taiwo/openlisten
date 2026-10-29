import { ADMIN_PATH } from '../constants.ts';
import type { AdminSection } from '../types.ts';

export function adminUrl(
  section: AdminSection,
  extra: Record<string, string> = {},
): string {
  return `${ADMIN_PATH}?${new URLSearchParams({ section, ...extra }).toString()}`;
}
