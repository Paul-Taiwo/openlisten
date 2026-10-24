import {
  CONFIG_UNAVAILABLE_TITLE,
  SETTINGS_UNREADABLE,
} from '../../lib/constants.ts';
import { EmptyState } from '../EmptyState.tsx';

export function ConfigUnavailable() {
  return (
    <EmptyState title={CONFIG_UNAVAILABLE_TITLE} body={SETTINGS_UNREADABLE} />
  );
}
