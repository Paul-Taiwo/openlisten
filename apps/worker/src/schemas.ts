import { z } from 'zod';

export const pollJobSchema = z.object({ sourceId: z.uuid() });
export const mentionBatchJobSchema = z.object({
  projectId: z.uuid(),
  mentionIds: z.array(z.uuid()).min(1),
});
export const projectJobSchema = z.object({ projectId: z.uuid() });
export const reservationSchema = z.enum(['reserved', 'held', 'full']);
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
