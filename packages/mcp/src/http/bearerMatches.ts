import { createHash, timingSafeEqual } from 'node:crypto';

import { bearerHeaderSchema } from '../schemas.ts';

export function bearerMatches(header: unknown, token: string): boolean {
  const presented = bearerHeaderSchema.safeParse(header);
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return (
    presented.success && timingSafeEqual(digest(presented.data), digest(token))
  );
}
