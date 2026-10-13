import { z } from 'zod';

import { HN_MAX_HITS_PER_PAGE, MAX_TIMER_MS } from './constants.ts';

const configSchema = z.object({
  DATABASE_URL: z.url({ error: 'is not a valid URL' }),
  REDIS_URL: z.url({ error: 'is not a valid URL' }),
  HN_HITS_PER_PAGE: z.coerce
    .number()
    .int()
    .min(1)
    .max(HN_MAX_HITS_PER_PAGE)
    .default(100),
  HN_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
  HN_INITIAL_LOOKBACK_HOURS: z.coerce.number().int().positive().default(24),
  SEARCH_OVERLAP_MINUTES: z.coerce.number().int().nonnegative().default(15),
  RSS_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
  LOBSTERS_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const result = configSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const name = issue.path.join('.');
      return source[name] === undefined
        ? `${name} is missing`
        : `${name} ${issue.message}`;
    });
    throw new Error(`Invalid configuration: ${problems.join(', ')}`);
  }
  return result.data;
}
