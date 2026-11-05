import {
  briefScheduleSchema,
  issueMcpTokenSchema,
  revokeMcpTokenSchema,
  KEYWORD_GROUPS,
  OUTBOUND_SCHEMES,
  SMTP_TLS_MODES,
  MAX_POLL_INTERVAL_MINUTES,
  MENTION_STATES,
  routeMatchSchema,
  MIN_POLL_INTERVAL_MINUTES,
  OAUTH_PROVIDERS,
  xHandleSchema,
} from '@openlisten/core';
import { keywordTermSchema } from '@openlisten/llm';
import {
  manualOutputConfigSchema,
  outputPatchSchema,
  ROUTE_NAME_MAX_LENGTH,
} from '@openlisten/outputs';
import { z } from 'zod';

import {
  LINEAR_TEAM_ID_MAX,
  MOVED_SETTINGS_SECTION_IDS,
  BRIEF_ROUTES_MAX,
  BUDGET_PROVIDERS,
  ADMIN_FIELD_MAX_LENGTH,
  ADMIN_SECTIONS,
  CONNECTION_CHECKS,
  CONNECTION_KEYS,
  DEFAULTS_KEYS,
  ROUTES_PER_SAVE_MAX,
  RSS_URLS_MAX,
  USD_COLUMN_MAX,
  HANDLE_PREFIX,
  KEYWORD_CHOICES_MAX,
  KEYWORD_POSITION_MAX,
  PRODUCT_DESCRIPTION_MAX_LENGTH,
  PRODUCT_NAME_MAX_LENGTH,
  LISTEN_SOURCE_TYPES,
  SETTINGS_SECTION_IDS,
  SETUP_STEP_IDS,
  FEED_SORTS,
  FEED_STATUSES,
  RELEVANCE_MAX,
  SEARCH_MAX_LENGTH,
  SOURCE_TYPES,
  THEMES,
  NETWORK_RISKS,
  OAUTH_CALLBACK_PARAM_MAX,
} from './constants.ts';
import { usableTerm } from './setup/usableTerm.ts';

export const clientAddressSchema = z.union([z.ipv4(), z.ipv6()]);

export const themeSchema = z.enum(THEMES);

export const iconCollectionSchema = z.object({
  width: z.number(),
  height: z.number(),
  icons: z.record(z.string(), z.object({ body: z.string() })),
});

export const projectIdSchema = z.uuid();
export const workspaceIdSchema = z.uuid();

export const projectParamSchema = z.object({
  project: z.string().optional().catch(''),
});

export const routeParamsSchema = projectParamSchema.extend({
  route: z.uuid().optional(),
  kind: z
    .enum(['slack', 'discord', 'linear', 'webhook'])
    .optional()
    .catch(undefined),
});

export const abandonParamsSchema = projectParamSchema.extend({
  route: z.uuid(),
});

export const connectParamsSchema = projectParamSchema.extend({
  intent: z.uuid(),
});

export const movedSettingsSectionSchema = z.enum(MOVED_SETTINGS_SECTION_IDS);

export const connectResultParamSchema = z
  .enum(['denied', 'expired', 'failed', 'uncertain', 'refused'])
  .optional()
  .catch(undefined);

export const settingsParamsSchema = projectParamSchema.extend({
  section: z
    .enum(SETTINGS_SECTION_IDS)
    .nullable()
    .default('project')
    .catch(null),
  connect: connectResultParamSchema,
  removed: z
    .enum([
      'disconnected',
      'manual-slack',
      'manual',
      'manual-linear',
      'abandoned',
      'abandoned-check',
      'abandoned-renewal',
    ])
    .optional()
    .catch(undefined),
  cleanupBefore: z
    .string()
    .regex(/^[0-9]{1,15}_[^_]+$/)
    .transform((value) => {
      const [time, id] = value.split('_');
      return { createdAt: new Date(Number(time)), id };
    })
    .pipe(z.object({ createdAt: z.date(), id: z.uuid() }))
    .optional()
    .catch(undefined),
});

export const feedParamsSchema = z.object({
  status: z.enum(FEED_STATUSES).catch('open'),
  sort: z.enum(FEED_SORTS).catch('latest'),
  q: z.string().trim().max(SEARCH_MAX_LENGTH).catch(''),
  label: z
    .string()
    .regex(/^[a-z_]+$/)
    .nullable()
    .catch(null),
  source: z.enum(SOURCE_TYPES).nullable().catch(null),
  min: z.coerce.number().int().min(0).max(RELEVANCE_MAX).catch(0),
  mention: z.uuid().nullable().catch(null),
});

export const newMentionsInputSchema = z.object({
  params: feedParamsSchema,
  since: z.iso.datetime(),
});

export const mentionIdSchema = z.uuid();
export const labelIdSchema = z.string().regex(/^[a-z_]+$/);
export const mentionStateInputSchema = z.object({
  mentionId: mentionIdSchema,
  state: z.enum(MENTION_STATES),
});
export const relabelInputSchema = z.object({
  mentionId: mentionIdSchema,
  labelId: labelIdSchema,
});

export const sourceTypeSchema = z.enum(SOURCE_TYPES);

export const passwordSchema = z.string().min(1);
export const optionalPasswordSchema = passwordSchema.nullable();

export const capEditSchema = z.object({
  provider: z.enum(BUDGET_PROVIDERS),
  capUsd: z.number().nonnegative().max(USD_COLUMN_MAX).nullable(),
  password: optionalPasswordSchema,
});

export const briefParamsSchema = z.object({
  date: z.iso.date().nullable().catch(null),
  project: z.string().optional().catch(''),
});

const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === '' ? null : value));

export const productFormSchema = z.object({
  name: z.string().trim().min(1).max(PRODUCT_NAME_MAX_LENGTH),
  website: z
    .string()
    .trim()
    .pipe(z.url({ protocol: /^https?$/ })),
  description: z.string().trim().min(1).max(PRODUCT_DESCRIPTION_MAX_LENGTH),
  xHandle: z
    .string()
    .trim()
    .transform((value) =>
      value.startsWith(HANDLE_PREFIX)
        ? value.slice(HANDLE_PREFIX.length)
        : value,
    )
    .pipe(optionalText)
    .pipe(xHandleSchema.nullable()),
});

export const keywordChoicesSchema = z
  .array(
    z
      .object({
        term: keywordTermSchema,
        group: z.enum(KEYWORD_GROUPS),
        position: z.int().min(0).max(KEYWORD_POSITION_MAX).nullable(),
        kept: z.boolean(),
      })
      .refine(({ term, group }) => usableTerm(term, group)),
  )
  .max(KEYWORD_CHOICES_MAX);

export const packChoiceSchema = z.array(z.string());

export const projectChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('product'), product: productFormSchema }),
  z.object({ kind: z.literal('keywords'), choices: keywordChoicesSchema }),
  z.object({ kind: z.literal('region'), packs: packChoiceSchema }),
  z.object({ kind: z.literal('term'), term: keywordTermSchema }),
]);

export const suggestionIdSchema = z.uuid();
export const suggestionTargetSchema = z.object({
  projectId: projectIdSchema,
  suggestionId: suggestionIdSchema,
});

export const setupParamsSchema = z.object({
  step: z.enum(SETUP_STEP_IDS).catch(SETUP_STEP_IDS[0]),
  from: z.enum(SETUP_STEP_IDS).optional().catch(undefined),
  project: z.string().optional().catch(''),
  connect: connectResultParamSchema,
  intent: z.uuid().optional().catch(undefined),
});

export const connectionsFormSchema = z.object({
  revision: z.int().nonnegative(),
  password: optionalPasswordSchema,
  set: z.partialRecord(z.enum(CONNECTION_KEYS), z.string().trim().min(1)),
  clear: z.array(z.enum(CONNECTION_KEYS)),
  sources: z.object({
    hn: z.boolean(),
    lobsters: z.boolean(),
    rss: z.array(z.url({ protocol: /^https?$/ })).max(RSS_URLS_MAX),
  }),
});

export const liveSourcesSchema = z.object({
  listen: z.record(z.enum(LISTEN_SOURCE_TYPES), z.boolean()),
  rss: z
    .array(z.object({ url: z.url({ protocol: /^https?$/ }), on: z.boolean() }))
    .max(RSS_URLS_MAX),
  xPollIntervalMinutes: z
    .int()
    .min(MIN_POLL_INTERVAL_MINUTES)
    .max(MAX_POLL_INTERVAL_MINUTES)
    .nullable(),
  xConsent: z.boolean(),
});

export const briefChoiceSchema = z.object({
  useDefault: z.boolean(),
  schedule: briefScheduleSchema,
});

const routeIdsSchema = z
  .array(z.uuid())
  .max(BRIEF_ROUTES_MAX)
  .refine((ids) => new Set(ids).size === ids.length);

export const briefRoutesSchema = z
  .object({ selected: routeIdsSchema, shown: routeIdsSchema })
  .refine(({ selected, shown }) => selected.every((id) => shown.includes(id)));

export const settingsTabFormSchema = connectionsFormSchema
  .omit({ sources: true })
  .extend({
    sources: liveSourcesSchema.nullable(),
    brief: briefChoiceSchema.nullable().default(null),
    briefRoutes: briefRoutesSchema.nullable().default(null),
  });

export const saveSettingsTabInputSchema = z.object({
  projectId: projectIdSchema,
  form: settingsTabFormSchema,
});

export const defaultsFormSchema = z.object({
  revision: z.int().nonnegative(),
  password: optionalPasswordSchema,
  set: z.partialRecord(z.enum(DEFAULTS_KEYS), z.string().trim().min(1)),
  clear: z.array(z.enum(DEFAULTS_KEYS)),
});

export const connectionCheckSchema = z.enum(CONNECTION_CHECKS);

export const costFormSchema = z.object({
  xCapUsd: z.number().nonnegative().max(USD_COLUMN_MAX).nullable(),
  llmBudgetUsd: z.number().nonnegative().max(USD_COLUMN_MAX).nullable(),
  pollIntervalMinutes: z
    .int()
    .min(MIN_POLL_INTERVAL_MINUTES)
    .max(MAX_POLL_INTERVAL_MINUTES)
    .nullable(),
  password: optionalPasswordSchema,
});

export const previewConsentSchema = z.literal(true);

export const previewMemorySchema = z.object({
  fingerprint: z.string(),
  sampledAt: z.iso.datetime(),
  estimatedMonthlyCostUsd: z.number().nonnegative(),
  lowerBound: z.boolean(),
});

export const xStartConsentSchema = z.boolean();

export const routeInputSchema = z.object({
  name: z
    .string()
    .trim()
    .max(ROUTE_NAME_MAX_LENGTH)
    .transform((value) => (value === '' ? null : value)),
  output: manualOutputConfigSchema,
  match: routeMatchSchema,
  briefs: z.boolean(),
});

export const routeChangeSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), route: routeInputSchema }),
  z.object({
    op: z.literal('update'),
    id: z.uuid(),
    name: routeInputSchema.shape.name,
    match: routeMatchSchema,
    briefs: z.boolean(),
    output: outputPatchSchema,
  }),
  z.object({ op: z.literal('remove'), id: z.uuid() }),
]);

export const routesSaveSchema = z.object({
  add: routeInputSchema.nullable(),
  remove: z.array(z.uuid()).max(ROUTES_PER_SAVE_MAX),
  password: optionalPasswordSchema,
});
export const saveRouteInputSchema = z.object({
  projectId: projectIdSchema,
  change: routeChangeSchema,
  password: optionalPasswordSchema,
});
export const saveRoutesInputSchema = z.object({
  projectId: projectIdSchema,
  save: routesSaveSchema,
});
export const testSavedRouteInputSchema = z.object({
  projectId: projectIdSchema,
  routeId: z.uuid(),
});

export const testRouteInputSchema = z.object({
  projectId: projectIdSchema,
  output: manualOutputConfigSchema,
  password: optionalPasswordSchema,
});

const adminValueSchema = z.string().trim().max(ADMIN_FIELD_MAX_LENGTH);

export const adminFormSchema = z.discriminatedUnion('section', [
  z
    .object({
      section: z.literal('prices'),
      values: z.record(z.string(), adminValueSchema),
    })
    .strict(),
  z
    .object({
      section: z.literal('advanced'),
      values: z.record(z.string(), adminValueSchema),
    })
    .strict(),
  z
    .object({
      section: z.literal('plans'),
      free: z.record(z.string(), adminValueSchema),
      signupOpen: z.boolean(),
      maxWorkspaces: adminValueSchema,
    })
    .strict(),
  z
    .object({
      section: z.literal('limits'),
      limits: z.record(z.string(), adminValueSchema),
      jevModels: adminValueSchema.nullable(),
    })
    .strict(),
  z
    .object({
      section: z.literal('packs'),
      available: z.array(adminValueSchema),
    })
    .strict(),
  z
    .object({
      section: z.literal('system-email'),
      email: z
        .object({
          host: adminValueSchema,
          port: adminValueSchema,
          user: adminValueSchema,
          from: adminValueSchema,
        })
        .strict()
        .nullable(),
      password: z.string().max(ADMIN_FIELD_MAX_LENGTH).nullable(),
    })
    .strict(),
]);

export const adminSectionSchema = z.enum(ADMIN_SECTIONS);

export const adminRevisionSchema = z.int().nonnegative();

export const adminParamsSchema = z.object({
  section: adminSectionSchema.catch('workspaces'),
  q: z.string().trim().max(ADMIN_FIELD_MAX_LENGTH).catch(''),
  account: z.uuid().optional().catch(undefined),
});

export const adminAccountTargetSchema = z.uuid();

export const sampleRequestSchema = z.object({}).strict();

export const superAdminChangeSchema = z
  .object({
    targetId: z.uuid(),
    superAdmin: z.boolean(),
    acknowledged: z.boolean(),
  })
  .strict()
  .refine((change) => change.superAdmin || change.acknowledged);

export const acknowledgementSchema = z.boolean();

const networkText = z.string().max(ADMIN_FIELD_MAX_LENGTH);

export const networkFormSchema = z
  .object({
    workspaceId: networkText,
    revision: z.int().nonnegative(),
    label: networkText,
    scheme: networkText,
    host: networkText,
    port: networkText,
    address: networkText,
    cidr: networkText,
    smtpTls: networkText,
  })
  .strict();

export const networkProposalSchema = z
  .object({
    workspaceId: z.uuid(),
    revision: z.int().nonnegative(),
    label: z.string(),
    scheme: z.enum(OUTBOUND_SCHEMES),
    host: z.string(),
    port: z.int(),
    address: z.string(),
    cidr: z.string().nullable(),
    smtpTls: z.enum(SMTP_TLS_MODES).nullable(),
  })
  .strict();

export const networkAcknowledgementSchema = z
  .object({
    proposal: networkProposalSchema,
    risks: z.array(z.enum(NETWORK_RISKS)),
  })
  .strict()
  .nullable();

export const networkRemovalSchema = z
  .object({
    workspaceId: z.uuid(),
    revision: z.int().nonnegative(),
    id: z.uuid(),
  })
  .strict();
export const saveConnectionsInputSchema = z.object({
  projectId: projectIdSchema,
  form: connectionsFormSchema,
});
export const testConnectionInputSchema = z.object({
  kind: connectionCheckSchema,
  form: connectionsFormSchema.pick({ set: true, clear: true }),
  password: optionalPasswordSchema,
});
export const saveCostInputSchema = z.object({
  projectId: projectIdSchema,
  form: costFormSchema,
});
export const previewXInputSchema = z.object({
  projectId: projectIdSchema,
  change: projectChangeSchema.nullable(),
  consent: previewConsentSchema,
});
export const projectChangeInputSchema = z.object({
  projectId: projectIdSchema,
  change: projectChangeSchema,
});

export const mcpTokenIssueInputSchema = z
  .object({
    grant: issueMcpTokenSchema.omit({ workspaceId: true }),
    password: passwordSchema,
  })
  .strict();

export const mcpTokenRevokeInputSchema = revokeMcpTokenSchema.omit({
  workspaceId: true,
});

export const oauthProviderSchema = z.enum(OAUTH_PROVIDERS);

export const startConnectInputSchema = z
  .object({ provider: oauthProviderSchema })
  .strict();

export const connectCallbackQuerySchema = z.object({
  state: z.string().min(1).max(OAUTH_CALLBACK_PARAM_MAX),
  code: z.string().min(1).max(OAUTH_CALLBACK_PARAM_MAX).optional(),
  error: z.string().max(OAUTH_CALLBACK_PARAM_MAX).optional(),
  iss: z.string().max(OAUTH_CALLBACK_PARAM_MAX).optional(),
});

export const deleteWorkspaceInputSchema = z.object({
  password: passwordSchema,
  confirmName: z.string(),
});

export const deleteProjectInputSchema = z.object({
  password: passwordSchema,
  confirmName: z.string().nullable(),
});

export const deleteAccountInputSchema = z.object({
  password: passwordSchema,
});

export const abandonInputSchema = z.object({
  projectId: projectIdSchema,
  routeId: z.uuid(),
  password: optionalPasswordSchema,
  acknowledged: z.literal(true),
});

export const loadLinearTeamsInputSchema = z.object({
  intentId: z.uuid(),
  more: z.boolean(),
});

export const activateConnectInputSchema = z.object({
  projectId: projectIdSchema,
  intentId: z.uuid(),
  draft: z.boolean(),
  teamId: z.string().min(1).max(LINEAR_TEAM_ID_MAX).nullable(),
  route: routeInputSchema.omit({ output: true }),
});

export const cancelConnectInputSchema = z.object({ intentId: z.uuid() });
