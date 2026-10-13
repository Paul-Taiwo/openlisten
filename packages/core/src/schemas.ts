import { z } from 'zod';

export const rawMentionSchema = z.object({
  sourceType: z.string().min(1),
  externalId: z.string().min(1),
  url: z.url({ protocol: /^https?$/ }),
  author: z.string().nullable(),
  text: z.string().min(1),
  createdAt: z.date(),
});

export type RawMention = z.infer<typeof rawMentionSchema>;
