import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import {
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  UNTRUSTED_NOTE,
} from '../constants.ts';
import {
  createLinearIssueInput,
  getBriefInput,
  listLeadsInput,
  markHandledInput,
  searchMentionsInput,
} from '../schemas.ts';
import { createLinearIssueFromMention } from '../tools/createLinearIssueFromMention.ts';
import { getBrief } from '../tools/getBrief.ts';
import { listLeads } from '../tools/listLeads.ts';
import { markHandled } from '../tools/markHandled.ts';
import { searchMentions } from '../tools/searchMentions.ts';
import type { McpDeps } from '../types.ts';
import { runTool } from './runTool.ts';

export function createMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
  });
  server.registerTool(
    'search_mentions',
    {
      description: `Search or list stored mentions by words, label, source and time, newest first, without copies of the same post, with url, label, relevance and summary. ${UNTRUSTED_NOTE}`,
      inputSchema: searchMentionsInput,
      annotations: { readOnlyHint: true },
    },
    async (args) => runTool(deps, () => searchMentions(deps, args)),
  );
  server.registerTool(
    'get_brief',
    {
      description: `The latest stored daily brief, or the one for a date, as plain text with links. ${UNTRUSTED_NOTE}`,
      inputSchema: getBriefInput,
      annotations: { readOnlyHint: true },
    },
    async (args) => runTool(deps, () => getBrief(deps, args)),
  );
  server.registerTool(
    'list_leads',
    {
      description: `Mentions labelled lead (or a pack label under lead), most relevant first. ${UNTRUSTED_NOTE}`,
      inputSchema: listLeadsInput,
      annotations: { readOnlyHint: true },
    },
    async (args) => runTool(deps, () => listLeads(deps, args)),
  );
  server.registerTool(
    'mark_handled',
    {
      description:
        'Mark a mention and its copies as handled so they drop out of the open feed.',
      inputSchema: markHandledInput,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args) => runTool(deps, () => markHandled(deps, args)),
  );
  server.registerTool(
    'create_linear_issue_from_mention',
    {
      description:
        "Create a Linear issue for a mention using the project's Linear route, or return the existing issue that already links the mention URL.",
      inputSchema: createLinearIssueInput,
      annotations: {
        readOnlyHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) =>
      runTool(deps, () => createLinearIssueFromMention(deps, args)),
  );
  return server;
}
