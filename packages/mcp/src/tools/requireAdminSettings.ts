import { adminConfig, type DbTransaction } from '@openlisten/core';

import { ADMIN_SETTINGS_MESSAGE } from '../constants.ts';
import type { McpDeps } from '../types.ts';
import { McpToolError } from './mcpToolError.ts';

export async function requireAdminSettings(
  deps: McpDeps,
  transaction?: DbTransaction,
): Promise<void> {
  const { status } = await adminConfig(transaction ?? deps.db, deps.env);
  if (status !== 'ok') throw new McpToolError(ADMIN_SETTINGS_MESSAGE);
}
