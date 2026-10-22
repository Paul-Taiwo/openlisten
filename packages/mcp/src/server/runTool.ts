import { safeErrorDiagnostic } from '@openlisten/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { INTERNAL_ERROR_MESSAGE, MCP_TOOL_FAILED } from '../constants.ts';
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
    deps.logger.error(safeErrorDiagnostic(error), MCP_TOOL_FAILED);
    throw new McpToolError(INTERNAL_ERROR_MESSAGE);
  }
}
