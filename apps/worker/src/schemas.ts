import { z } from 'zod';

export const pollJobSchema = z.object({ sourceId: z.uuid() });
export const classifyJobSchema = z.object({
  projectId: z.uuid(),
  mentionIds: z.array(z.uuid()).min(1),
});
