import { INSTANCE_PATH } from '../constants.ts';
import type { InstanceSection } from '../types.ts';

export function instanceUrl(section: InstanceSection): string {
  return `${INSTANCE_PATH}?section=${section}`;
}
