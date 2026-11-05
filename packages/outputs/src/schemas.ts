import { BRIEF_MAX_ACTIONS, CORE_LABELS, SENTIMENTS } from '@openlisten/core';
import { z } from 'zod';

import {
  LINEAR_TEAMS_PAGE,
  OAUTH_NAME_MAX,
  OAUTH_TOKEN_MAX,
  OAUTH_URL_MAX,
  ROUTE_NAME_MAX_LENGTH,
  SMTP_REPLY_MAX,
  SMTP_TRANSIENT_MIN,
} from './constants.ts';

export const httpUrlSchema = z.url({ protocol: /^https?$/ }).refine((value) => {
  const url = URL.parse(value);
  return url === null || (url.username === '' && url.password === '');
}, 'must not contain URL credentials');
export const httpsUrlSchema = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = URL.parse(value);
  return url === null || (url.username === '' && url.password === '');
}, 'must not contain URL credentials');
const slackOutputSchema = z.object({
  kind: z.literal('slack'),
  webhookUrl: httpsUrlSchema,
});
const discordOutputSchema = z.object({
  kind: z.literal('discord'),
  webhookUrl: httpsUrlSchema,
});
const webhookOutputSchema = z.object({
  kind: z.literal('webhook'),
  url: httpUrlSchema,
  secret: z.string().min(32),
});
const manualLinearOutputSchema = z
  .object({
    kind: z.literal('linear'),
    apiKey: z
      .string()
      .trim()
      .min(1)
      .regex(/^[\x21-\x7e]+$/),
    teamId: z.string().trim().min(1),
  })
  .strict();
const connectedLinearOutputSchema = z
  .object({
    kind: z.literal('linear'),
    teamId: z.string().trim().min(1),
    connectionId: z.uuid(),
  })
  .strict();
export const manualOutputConfigSchema = z.discriminatedUnion('kind', [
  slackOutputSchema,
  discordOutputSchema,
  webhookOutputSchema,
  manualLinearOutputSchema,
]);
export const outputConfigSchema = z.union([
  slackOutputSchema,
  discordOutputSchema,
  webhookOutputSchema,
  manualLinearOutputSchema,
  connectedLinearOutputSchema,
]);
export const outputPatchSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('slack'), webhookUrl: z.string().optional() }),
  z.object({ kind: z.literal('discord'), webhookUrl: z.string().optional() }),
  z.object({
    kind: z.literal('webhook'),
    url: z.string().optional(),
    secret: z.string().optional(),
  }),
  z.object({
    kind: z.literal('linear'),
    apiKey: z.string().optional(),
    teamId: z.string().optional(),
  }),
]);
export const slackResponseSchema = z.literal('ok');
export const discordResponseSchema = z.object({
  id: z.string().regex(/^\d+$/),
});
export const webhookSignatureSchema = z.string().regex(/^v1=[a-f\d]{64}$/i);
export const linearEnvelopeSchema = z.object({
  data: z.unknown().optional(),
  errors: z
    .array(
      z.object({
        message: z.string(),
        extensions: z
          .object({
            code: z.string().optional(),
            type: z.string().optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});
export const linearIssueSchema = z.object({
  id: z.string().min(1),
  url: httpsUrlSchema,
});
export const linearAttachmentsSchema = z.object({
  attachmentsForURL: z.object({
    nodes: z.array(z.object({ issue: linearIssueSchema })),
  }),
});
export const linearRecoverySchema = z.object({
  issues: z.object({ nodes: z.array(linearIssueSchema) }),
});
export const linearCreateSchema = z.object({
  issueCreate: z.object({ success: z.literal(true), issue: linearIssueSchema }),
});
export const linearAttachSchema = z.object({
  attachmentCreate: z.object({ success: z.literal(true) }),
});

export const labelCountSchema = z.object({
  label: z.string(),
  count: z.int().nonnegative(),
});
export const spikePostSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
  sourceType: z.string(),
  author: z.string().nullable(),
  text: z.string(),
  summary: z.string().nullable(),
  label: z.string().nullable(),
  relevance: z.int().min(0).max(100).nullable(),
  createdAt: z.coerce.date(),
  foundersTagged: z.array(z.string()),
});
export const spikeSurgeSchema = z.object({
  requestedHours: z.number().nonnegative(),
  grantedHours: z.number().nonnegative(),
  until: z.coerce.date().nullable(),
  projectedCostUsd: z.number().nonnegative(),
  remainingBudgetUsd: z.number().nonnegative(),
});
export const spikeAlertSchema = z.object({
  project: z.object({ id: z.uuid(), name: z.string() }),
  detectedAt: z.coerce.date(),
  windowMinutes: z.int().positive(),
  mentions: z.int().nonnegative(),
  authors: z.int().nonnegative(),
  weightedCount: z.number().nonnegative(),
  baselinePerWindow: z.number().nonnegative(),
  founderTags: z.int().nonnegative(),
  labelCounts: z.array(labelCountSchema),
  topPosts: z.array(spikePostSchema),
  surge: spikeSurgeSchema.nullable(),
});

export const alertMentionSchema = z.object({
  id: z.string().min(1),
  url: z.url({ protocol: /^https?$/ }),
  sourceType: z.string(),
  author: z.string().nullable(),
  text: z.string(),
  label: z.string(),
  parentLabel: z.enum(CORE_LABELS),
  sentiment: z.enum(SENTIMENTS),
  relevance: z.int().min(0).max(100),
  summary: z.string().nullable(),
  createdAt: z.coerce.date(),
});
export const briefGroupSchema = z.object({
  label: z.string(),
  summary: z.string().nullable(),
  mentions: z.array(alertMentionSchema),
});
export const briefActionSchema = z.object({
  mention: alertMentionSchema,
  reason: z.string().nullable(),
});
export const briefPileOnSchema = z.object({
  detectedAt: z.coerce.date(),
  windowMinutes: z.int().positive(),
  mentions: z.int().nonnegative(),
  authors: z.int().nonnegative(),
  founderTags: z.int().nonnegative(),
});
export const briefSchema = z
  .object({
    project: z.object({ id: z.string().min(1), name: z.string() }),
    date: z.iso.date(),
    periodStart: z.coerce.date(),
    periodEnd: z.coerce.date(),
    mentionsSeen: z.int().nonnegative(),
    relevantCount: z.int().nonnegative(),
    overview: z.string().nullable(),
    groups: z.array(briefGroupSchema),
    actions: z.array(briefActionSchema).max(BRIEF_MAX_ACTIONS),
    quiet: z.boolean(),
    pileOns: z.array(briefPileOnSchema).default([]),
    overflow: z
      .array(z.object({ label: z.string(), count: z.int().positive() }))
      .default([]),
    feedUrl: z.url().nullable().default(null),
  })
  .refine(
    (brief) => brief.periodStart < brief.periodEnd,
    'periodStart must precede periodEnd',
  );
export const smtpErrorSchema = z.object({
  code: z.string().optional(),
  responseCode: z.int().min(SMTP_TRANSIENT_MIN).max(SMTP_REPLY_MAX).optional(),
});
export const smtpResultSchema = z.object({
  rejected: z.array(z.unknown()),
});

export const linearTeamSchema = z.object({
  team: z.object({ id: z.string() }).nullable(),
});

export const routeNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(ROUTE_NAME_MAX_LENGTH)
  .nullable();

const providerId = z.string().min(1).max(64);
const providerName = z.string().max(OAUTH_NAME_MAX);
const providerToken = z
  .string()
  .min(1)
  .max(OAUTH_TOKEN_MAX)
  .regex(/^[\x21-\x7E]+$/);

export const oauthErrorSchema = z.object({ error: z.string().max(100) });

export const slackOAuthResponseSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(false), error: z.string().max(100) }),
  z.object({
    ok: z.literal(true),
    scope: z.string().max(OAUTH_URL_MAX),
    team: z.object({ id: providerId, name: providerName }),
    incoming_webhook: z.object({
      channel: providerName,
      channel_id: providerId,
      configuration_url: z.string().max(OAUTH_URL_MAX),
      url: z.string().max(OAUTH_URL_MAX),
    }),
  }),
]);

export const discordOAuthResponseSchema = z.object({
  scope: z.string().max(OAUTH_URL_MAX),
  webhook: z.object({
    id: z.string().regex(/^[0-9]{1,20}$/),
    token: z
      .string()
      .min(1)
      .max(OAUTH_NAME_MAX)
      .regex(/^[A-Za-z0-9_-]+$/),
    channel_id: providerId,
    guild_id: providerId,
    name: providerName,
    url: z.string().max(OAUTH_URL_MAX).optional(),
  }),
});

export const linearOAuthResponseSchema = z.object({
  access_token: providerToken,
  refresh_token: providerToken,
  token_type: z.string().regex(/^bearer$/i),
  expires_in: z.int().positive(),
  scope: z.union([
    z
      .string()
      .max(OAUTH_URL_MAX)
      .transform((value) => value.split(/[ ,]+/)),
    z.array(z.string().max(100)).max(50),
  ]),
});

export const discordErrorSchema = z.object({ code: z.int() });
export const discordWebhookIdSchema = z.string().regex(/^[0-9]{1,20}$/);
export const discordWebhookTokenSchema = z
  .string()
  .min(1)
  .max(OAUTH_NAME_MAX)
  .regex(/^[A-Za-z0-9_-]+$/);

const linearName = z.string().min(1).max(OAUTH_NAME_MAX);

export const linearTeamsSchema = z.object({
  organization: z.object({ id: providerId, name: linearName }),
  teams: z.object({
    nodes: z
      .array(z.object({ id: providerId, name: linearName }))
      .max(LINEAR_TEAMS_PAGE),
    pageInfo: z.discriminatedUnion('hasNextPage', [
      z.object({
        hasNextPage: z.literal(true),
        endCursor: z.string().min(1).max(OAUTH_URL_MAX),
      }),
      z.object({
        hasNextPage: z.literal(false),
        endCursor: z.string().max(OAUTH_URL_MAX).nullable(),
      }),
    ]),
  }),
});
