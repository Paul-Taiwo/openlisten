import {
  CONFIG_UNAVAILABLE_TITLE,
  SETTINGS_UNREADABLE,
  SETTINGS_UPGRADE_MEMBER,
  SETTINGS_UPGRADE_OPERATOR,
} from '../../lib/constants.ts';
import type { ShellData } from '../../lib/types.ts';
import { EmptyState } from '../EmptyState.tsx';

export function ConfigUnavailable({
  upgrade,
}: {
  upgrade: ShellData['upgrade'];
}) {
  return (
    <EmptyState
      title={CONFIG_UNAVAILABLE_TITLE}
      body={
        upgrade === null
          ? SETTINGS_UNREADABLE
          : upgrade === 'operator'
            ? SETTINGS_UPGRADE_OPERATOR
            : SETTINGS_UPGRADE_MEMBER
      }
    />
  );
}
