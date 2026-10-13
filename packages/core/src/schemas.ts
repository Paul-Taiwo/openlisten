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

export const httpsOriginSchema = z.url({ protocol: /^https$/ }).refine(
  (value) => {
    const url = new URL(value);
    return (
      url.username === '' &&
      url.password === '' &&
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === ''
    );
  },
  { error: 'must be an HTTPS origin without credentials' },
);
