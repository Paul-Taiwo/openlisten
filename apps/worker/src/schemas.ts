import { z } from 'zod';

import { PROJECT_JOB_FAMILIES, REDRIVE_FAMILIES } from './constants.ts';

export const pollJobSchema = z.object({ sourceId: z.uuid() });
export const jobIdSchema = z.string().min(1);
export const mentionBatchJobSchema = z.object({
  projectId: z.uuid(),
  mentionIds: z.array(z.uuid()).min(1),
});
export const projectJobSchema = z.object({ projectId: z.uuid() });
export const reservationSchema = z.enum(['reserved', 'held', 'full']);
export const outstandingKeySchema = z.object({
  family: z.enum(PROJECT_JOB_FAMILIES),
  workspaceId: z.uuid(),
});
export const redriveArgsSchema = z.object({
  workspace: z.uuid(),
  family: z.enum(REDRIVE_FAMILIES),
  project: z.uuid().optional(),
  'accept-uncertain': z.boolean(),
});
export const briefBuildJobSchema = z.object({
  projectId: z.uuid(),
  period: z.object({
    date: z.iso.date(),
    start: z.coerce.date(),
    end: z.coerce.date(),
  }),
});
export const spikeProjectJobSchema = z.object({
  projectId: z.uuid(),
  observedAt: z.coerce.date(),
});
export const jobDataSchema = z.record(z.string(), z.unknown());
export const deferralSchema = z.object({
  deferrals: z.int().nonnegative().default(0),
});
export const migrateArgsSchema = z
  .object({ 'infra-env': z.string().min(1) })
  .strict();
