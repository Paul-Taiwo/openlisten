import { ADMIN_PATH } from '../constants.ts';
import type { AdminSection } from '../types.ts';

export function adminUrl(section: AdminSection): string {
  return `${ADMIN_PATH}?section=${section}`;
}
