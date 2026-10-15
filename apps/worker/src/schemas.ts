import { z } from 'zod';

export const pollJobSchema = z.object({ sourceId: z.uuid() });
export const mentionBatchJobSchema = z.object({
  projectId: z.uuid(),
  mentionIds: z.array(z.uuid()).min(1),
});
export const suggestJobSchema = z.object({ projectId: z.uuid() });
