import { z } from 'zod';

import {
  ADMIN_PASSWORD_MIN_LENGTH,
  PLACEHOLDER_PASSWORD,
  SESSION_SECRET_MIN_LENGTH,
  BUDGET_PROVIDERS,
  FEED_SORTS,
  FEED_STATUSES,
  RELEVANCE_MAX,
  SEARCH_MAX_LENGTH,
  SESSION_SUBJECT,
  SOURCE_TYPES,
  THEMES,
} from './constants.ts';

export const authSettingsSchema = z.object({
  ADMIN_PASSWORD: z
    .string()
    .min(ADMIN_PASSWORD_MIN_LENGTH)
    .refine((password) => password !== PLACEHOLDER_PASSWORD),
  SESSION_SECRET: z.string().min(SESSION_SECRET_MIN_LENGTH),
});

export const sessionPayloadSchema = z.object({
  sub: z.literal(SESSION_SUBJECT),
  ver: z.int().nonnegative(),
});

export const sessionVersionSchema = z.coerce.number().int().nonnegative();

export const clientAddressSchema = z.union([z.ipv4(), z.ipv6()]);

export const loginFormSchema = z.object({
  password: z.string().min(1),
});

export const sessionCookieSchema = z.object({ value: z.string().min(1) });

export const themeSchema = z.enum(THEMES);

export const iconCollectionSchema = z.object({
  width: z.number(),
  height: z.number(),
  icons: z.record(z.string(), z.object({ body: z.string() })),
});

export const projectIdSchema = z.uuid();

export const projectParamSchema = z.object({
  project: z.union([z.string(), z.array(z.string())]).optional(),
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

export const mentionIdSchema = z.uuid();
export const handledSchema = z.boolean();
export const labelIdSchema = z.string().regex(/^[a-z_]+$/);

export const sourceTypeSchema = z.enum(SOURCE_TYPES);

export const capEditSchema = z.object({
  provider: z.enum(BUDGET_PROVIDERS),
  capUsd: z.number().nonnegative(),
});

export const briefParamsSchema = z.object({
  date: z.iso.date().nullable().catch(null),
  project: z.union([z.string(), z.array(z.string())]).optional(),
});
