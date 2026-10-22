import type { Capability } from '@openlisten/core';
import { PROJECT_SETTINGS_SECTIONS } from '../constants.ts';
import type { SettingsSection } from '../types.ts';

export function settingsCapability(section: SettingsSection): Capability {
  if (section === 'mcp') return 'issue-mcp';
  if (section === 'members') return 'manage-members';
  return PROJECT_SETTINGS_SECTIONS.some((id) => id === section)
    ? 'read'
    : 'manage-settings';
}
