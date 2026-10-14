import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { INTERNAL_ERROR_MESSAGE } from '../constants.ts';
import { McpToolError } from '../tools/mcpToolError.ts';
import type { McpDeps } from '../types.ts';
import { jsonResult } from './jsonResult.ts';

export async function runTool(
  deps: McpDeps,
  tool: () => Promise<unknown>,
): Promise<CallToolResult> {
  try {
    return jsonResult(await tool());
  } catch (error) {
    if (error instanceof McpToolError) throw error;
    deps.logger.error({ err: error }, 'MCP tool failed');
    throw new McpToolError(INTERNAL_ERROR_MESSAGE);
  }
}
