import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/sdk/types.js';
import { CORE_LABELS, RELEVANCE_MAX } from '@openlisten/core';
import { z } from 'zod';

import {
  BEARER_HEADER,
  QUERY_MAX_LENGTH,
  REQUEST_URL_BASE,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  LEADS_DEFAULT_MIN_RELEVANCE,
} from './constants.ts';

const project = z
  .string()
  .min(1)
  .optional()
  .describe('Project name or id; optional when there is only one project');
export const projectIdSchema = z.uuid();
const since = z.iso
  .datetime({ offset: true })
  .optional()
  .describe('Only mentions posted at or after this ISO 8601 time');
const limit = z
  .int()
  .min(1)
  .max(SEARCH_MAX_LIMIT)
  .default(SEARCH_DEFAULT_LIMIT)
  .describe('Maximum number of mentions to return');

export const searchMentionsInput = {
  project,
  query: z
    .string()
    .trim()
    .min(1)
    .max(QUERY_MAX_LENGTH)
    .optional()
    .describe('Words to search for in post text; leave out to list by filters'),
  label: z
    .string()
    .min(1)
    .optional()
    .describe(
      `Only this label. A core label (${CORE_LABELS.join(', ')}) also matches region pack labels under it, such as double_debit under complaint`,
    ),
  source: z
    .string()
    .min(1)
    .optional()
    .describe('Only this source, such as x or hn'),
  since,
  limit,
};

export const getBriefInput = {
  project,
  date: z.iso
    .date()
    .optional()
    .describe('Brief date as YYYY-MM-DD; defaults to the latest brief'),
};

export const listLeadsInput = {
  project,
  min_relevance: z
    .int()
    .min(0)
    .max(RELEVANCE_MAX)
    .default(LEADS_DEFAULT_MIN_RELEVANCE)
    .describe('Lowest relevance score, 0 to 100'),
  since,
  limit,
};

export const markHandledInput = {
  project,
  id: z.uuid().describe('Mention id'),
};

export const createLinearIssueInput = {
  project,
  mention_id: z.uuid().describe('Mention id'),
  team_id: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Linear team id of one of the project's Linear routes; required when the project has several",
    ),
};

export const bearerHeaderSchema = z
  .string()
  .regex(BEARER_HEADER)
  .transform((header) => header.replace(BEARER_HEADER, '$1'));

export const requestPathSchema = z
  .string()
  .refine((url) => URL.canParse(url, REQUEST_URL_BASE))
  .transform((url) => new URL(url, REQUEST_URL_BASE).pathname);

export const originHeaderSchema = z.string().optional();

export const sessionHeaderSchema = z.uuid().optional();
export const hostHeaderSchema = z.string().regex(/^[a-zA-Z0-9.:[\]-]+$/);

export const protocolHeaderSchema = z
  .enum(SUPPORTED_PROTOCOL_VERSIONS)
  .optional();
