import { effectiveConfig, type Config } from '@openlisten/core';

import {
  IMPORT_REQUIRED_MESSAGE,
  OPERATOR_SETTINGS_MESSAGE,
  SETTINGS_UNUSABLE_MESSAGE,
} from '../constants.ts';
import type { McpDeps } from '../types.ts';
import { McpToolError } from './mcpToolError.ts';

export async function workspaceConfig(
  deps: McpDeps,
  workspaceId: string,
): Promise<Config> {
  const effective = await effectiveConfig(deps.db, deps.env, workspaceId);
  if (effective.status === 'import-required')
    throw new McpToolError(IMPORT_REQUIRED_MESSAGE);
  if (effective.status === 'operator-invalid')
    throw new McpToolError(OPERATOR_SETTINGS_MESSAGE);
  if (effective.status !== 'ok')
    throw new McpToolError(SETTINGS_UNUSABLE_MESSAGE);
  return effective.config;
}
