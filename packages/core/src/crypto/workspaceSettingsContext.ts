import {
  BOUND_SECRET_VERSION,
  WORKSPACE_SETTINGS_PURPOSE,
} from '../constants.ts';

export function workspaceSettingsContext(workspaceId: string): string {
  return `${WORKSPACE_SETTINGS_PURPOSE}:${BOUND_SECRET_VERSION}:${workspaceId}`;
}
