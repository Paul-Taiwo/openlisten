import { operatorConfig, type DbTransaction } from '@openlisten/core';

import { OPERATOR_SETTINGS_MESSAGE } from '../constants.ts';
import type { McpDeps } from '../types.ts';
import { McpToolError } from './mcpToolError.ts';

export async function requireOperatorSettings(
  deps: McpDeps,
  transaction?: DbTransaction,
): Promise<void> {
  const { status } = await operatorConfig(transaction ?? deps.db, deps.env);
  if (status !== 'ok') throw new McpToolError(OPERATOR_SETTINGS_MESSAGE);
}
