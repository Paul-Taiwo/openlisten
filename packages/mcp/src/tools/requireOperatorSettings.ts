import { operatorConfig, type DbTransaction } from '@openlisten/core';

import {
  IMPORT_REQUIRED_MESSAGE,
  OPERATOR_SETTINGS_MESSAGE,
} from '../constants.ts';
import type { McpDeps } from '../types.ts';
import { McpToolError } from './mcpToolError.ts';

export async function requireOperatorSettings(
  deps: McpDeps,
  transaction?: DbTransaction,
): Promise<void> {
  const { status } = await operatorConfig(transaction ?? deps.db, deps.env);
  if (status === 'import-required')
    throw new McpToolError(IMPORT_REQUIRED_MESSAGE);
  if (status !== 'ok') throw new McpToolError(OPERATOR_SETTINGS_MESSAGE);
}
