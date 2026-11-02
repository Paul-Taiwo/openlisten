import {
  BLUESKY_MAX_PAGE_SIZE,
  GITHUB_MAX_PAGE_SIZE,
  GITHUB_MIN_BACKOFF_MS,
  HN_MAX_HITS_PER_PAGE,
  MAX_DATE_SECONDS,
  MAX_POLL_INTERVAL_MINUTES,
  MAX_TIMER_MS,
  MIN_POLL_INTERVAL_MINUTES,
  REDDIT_MAX_PAGE_SIZE,
  X_MAX_PAGE_SIZE,
  X_MIN_PAGE_SIZE,
  X_RECENT_SEARCH_MINUTES,
  httpsOriginSchema,
  xHandleSchema,
} from '@openlisten/core';
import { z } from 'zod';

export const hnConfigSchema = z.object({
  hitsPerPage: z.number().int().min(1).max(HN_MAX_HITS_PER_PAGE),
  timeoutMs: z.number().int().min(1).max(MAX_TIMER_MS),
  initialLookbackHours: z.number().int().positive(),
  overlapMinutes: z.number().int().nonnegative(),
});

export const hnCursorSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().nonnegative().max(MAX_DATE_SECONDS));

export const hnHitSchema = z.object({
  objectID: z.string().regex(/^\d+$/),
  author: z.string().nullable(),
  title: z.string().nullable().optional(),
  story_text: z.string().nullable().optional(),
  comment_text: z.string().nullable().optional(),
  created_at_i: z.number().int().nonnegative().max(MAX_DATE_SECONDS),
});

export const hnResponseSchema = z.object({ hits: z.array(hnHitSchema) });

export const rssConfigSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
  timeoutMs: z.number().int().min(1).max(MAX_TIMER_MS),
});

export const rssSourceConfigSchema = rssConfigSchema.pick({ url: true });

export const rssCursorSchema = z.iso.datetime();

export const lobstersConfigSchema = z.object({
  timeoutMs: z.number().int().min(1).max(MAX_TIMER_MS),
});

export const lobstersCursorSchema = z.object({
  stories: z.iso.datetime().nullable(),
  comments: z.iso.datetime().nullable(),
});

export const lobstersStorySchema = z.object({
  short_id: z.string().min(1),
  short_id_url: z.url(),
  created_at: z.iso.datetime({ offset: true }),
  title: z.string(),
  url: z.string(),
  description: z.string(),
  submitter_user: z.string(),
});

export const lobstersStoriesSchema = z.array(lobstersStorySchema);

export const githubConfigSchema = z.object({
  token: z.string().min(1).optional(),
  pageSize: z.number().int().min(1).max(GITHUB_MAX_PAGE_SIZE),
  timeoutMs: z.number().int().min(1).max(MAX_TIMER_MS),
  initialLookbackHours: z.number().int().positive(),
  overlapMinutes: z.number().int().nonnegative(),
  retryAttempts: z.number().int().nonnegative(),
  backoffMs: z.number().int().min(GITHUB_MIN_BACKOFF_MS).max(MAX_TIMER_MS),
  maxBackoffMs: z.number().int().min(1).max(MAX_TIMER_MS),
});

export const githubTimestampSchema = z.iso.datetime({ offset: true });
export const githubIssueSchema = z.object({
  id: z.number().int().positive(),
  html_url: z.url({ protocol: /^https$/ }),
  title: z.string(),
  body: z.string().nullable(),
  user: z.object({ login: z.string() }).nullable(),
  created_at: githubTimestampSchema,
});
export const githubIssuesSchema = z.object({
  total_count: z.number().int().nonnegative(),
  incomplete_results: z.boolean(),
  items: z.array(githubIssueSchema),
});
export const githubDiscussionSchema = z.object({
  id: z.string().min(1),
  url: z.url({ protocol: /^https$/ }),
  title: z.string(),
  bodyText: z.string(),
  author: z.object({ login: z.string() }).nullable(),
  createdAt: githubTimestampSchema,
});
export const githubDiscussionsSchema = z.object({
  data: z.object({
    search: z.object({
      discussionCount: z.number().int().nonnegative(),
      nodes: z.array(githubDiscussionSchema.nullable()),
      pageInfo: z.object({
        hasNextPage: z.boolean(),
        endCursor: z.string().nullable(),
      }),
    }),
  }),
});
export const githubErrorsSchema = z.object({
  errors: z.array(z.object({ type: z.string().optional() })).min(1),
});
export const githubHttpErrorSchema = z.object({ message: z.string() });
export function githubHeadersSchema(nowMs: number) {
  return z.object({
    remaining: z.coerce.number().int().nonnegative().nullable(),
    reset: z.coerce.number().nonnegative().nullable(),
    retryAfter: z
      .string()
      .transform((value) =>
        /^\d+(\.\d+)?$/.test(value)
          ? Number(value) * 1000
          : Math.max(0, Date.parse(value) - nowMs),
      )
      .pipe(z.number().nonnegative())
      .nullable(),
  });
}

export const blueskyConfigSchema = z.object({
  handle: z.string().min(1).optional(),
  appPassword: z.string().min(1).optional(),
  serviceUrl: httpsOriginSchema,
  pageSize: z.number().int().min(1).max(BLUESKY_MAX_PAGE_SIZE),
  timeoutMs: z.number().int().min(1).max(MAX_TIMER_MS),
  initialLookbackHours: z.number().int().positive(),
  overlapMinutes: z.number().int().nonnegative(),
});

export const blueskyTimestampSchema = z.iso.datetime({ offset: true });
export const blueskyDidSchema = z.string().regex(/^did:[a-z0-9]+:[^/?#\s]+$/);
export const blueskySessionSchema = z.object({
  accessJwt: z.string().min(1),
  refreshJwt: z.string().min(1),
  did: blueskyDidSchema,
  handle: z.string().min(1),
  active: z.boolean().optional(),
});
export const blueskyExpiredSchema = z.object({
  error: z.literal('ExpiredToken'),
});

export const blueskyPostSchema = z
  .object({
    uri: z
      .string()
      .regex(/^at:\/\/did:[^/]+\/app\.bsky\.feed\.post\/[a-zA-Z0-9._~:-]+$/),
    author: z.object({ did: blueskyDidSchema, handle: z.string().min(1) }),
    record: z.object({
      $type: z.literal('app.bsky.feed.post'),
      text: z.string(),
      createdAt: blueskyTimestampSchema,
    }),
    indexedAt: blueskyTimestampSchema,
  })
  .refine(
    (post) =>
      post.uri.startsWith(`at://${post.author.did}/app.bsky.feed.post/`),
    { error: 'Bluesky post URI does not match its author' },
  );
export const blueskySearchSchema = z.object({
  posts: z.array(blueskyPostSchema),
  cursor: z.string().min(1).optional(),
});

export const redditCredentialSchema = z.string().min(1).optional();
export const redditConfigSchema = z.object({
  clientId: redditCredentialSchema,
  clientSecret: redditCredentialSchema,
  username: redditCredentialSchema,
  password: redditCredentialSchema,
  userAgent: z
    .string()
    .min(1)
    .regex(/^[^\r\n]+$/)
    .optional(),
  pageSize: z.int().min(1).max(REDDIT_MAX_PAGE_SIZE),
  timeoutMs: z.int().min(1).max(MAX_TIMER_MS),
  initialLookbackHours: z.int().positive(),
  overlapMinutes: z.int().nonnegative(),
  maxWaitMs: z.int().min(1).max(MAX_TIMER_MS),
  retryAttempts: z.int().nonnegative(),
});
export const redditTimestampSchema = z
  .number()
  .nonnegative()
  .max(MAX_DATE_SECONDS);
export const redditCursorSchema = z
  .string()
  .regex(/^\d+(?:\.\d+)?$/)
  .transform(Number)
  .pipe(redditTimestampSchema);
export const redditTokenSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.literal('bearer'),
  expires_in: z.int().positive(),
});
export const redditPostSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+$/),
    name: z.string().regex(/^t3_[a-z0-9]+$/),
    title: z.string(),
    selftext: z.string(),
    author: z.string().nullable(),
    created_utc: redditTimestampSchema,
    permalink: z
      .string()
      .regex(/^\/r\/[A-Za-z0-9_]+\/comments\/[a-z0-9]+\/(?:[^\s?#\\]*)$/),
  })
  .refine(
    (post) =>
      post.name === `t3_${post.id}` &&
      new URL(post.permalink, 'https://www.reddit.com').pathname.split(
        '/',
      )[4] === post.id,
    'Reddit post identity does not match its permalink',
  );
export const redditListingSchema = z.object({
  kind: z.literal('Listing'),
  data: z.object({
    after: z
      .string()
      .regex(/^t3_[a-z0-9]+$/)
      .nullable(),
    children: z.array(
      z.object({ kind: z.literal('t3'), data: redditPostSchema }),
    ),
  }),
});
export const redditRateNumberSchema = z.coerce.number().nonnegative();

export const xLanguageSchema = z.string().regex(/^[a-z]{2,3}$/);
export const xIdSchema = z.string().regex(/^\d{1,19}$/);
export const xConfigSchema = z.object({
  bearerToken: z.string().min(1),
  projectId: z.string().min(1),
  ownHandle: xHandleSchema.optional(),
  queryKey: z.string().min(1).optional(),
  initialLookbackHours: z.int().positive(),
  pricePerPostRead: z.number().nonnegative(),
  maxResults: z.int().min(X_MIN_PAGE_SIZE).max(X_MAX_PAGE_SIZE),
  timeoutMs: z.int().positive().max(MAX_TIMER_MS),
  pollIntervalMinutes: z
    .int()
    .min(MIN_POLL_INTERVAL_MINUTES)
    .max(MAX_POLL_INTERVAL_MINUTES),
  surgeMode: z.boolean().default(false),
  surgePollIntervalMinutes: z
    .int()
    .min(MIN_POLL_INTERVAL_MINUTES)
    .max(MAX_POLL_INTERVAL_MINUTES),
  languages: z.array(xLanguageSchema),
  previewMaxResults: z.int().min(X_MIN_PAGE_SIZE).max(X_MAX_PAGE_SIZE),
  previewSampleMinutes: z.int().min(1).max(X_RECENT_SEARCH_MINUTES),
  previewCacheTtlSeconds: z.int().positive(),
});
export const xResponseSchema = z.object({
  data: z
    .array(
      z.object({
        id: xIdSchema,
        text: z.string().min(1),
        author_id: xIdSchema,
        created_at: z.iso.datetime({ offset: true }),
      }),
    )
    .default([]),
  includes: z
    .object({
      users: z
        .array(
          z.object({
            id: xIdSchema,
            username: xHandleSchema,
          }),
        )
        .default([]),
    })
    .optional(),
  meta: z.object({
    newest_id: xIdSchema.optional(),
    next_token: z.string().min(1).optional(),
    result_count: z.int().nonnegative(),
  }),
  errors: z.array(z.unknown()).optional(),
});
export const xPreviewSchema = z.object({
  sampledPosts: z.int().nonnegative(),
  sampleCostUsd: z.number().nonnegative(),
  estimatedMonthlyCostUsd: z.number().nonnegative(),
  lowerBound: z.boolean(),
  sampledAt: z.iso.datetime(),
});
export const xGapSchema = z.object({
  sinceId: xIdSchema.nullable(),
  newestId: xIdSchema,
  untilId: xIdSchema,
  startTime: z.iso.datetime().nullable(),
});
