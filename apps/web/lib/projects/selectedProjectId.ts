import 'server-only';

import { cookies } from 'next/headers';

import { PROJECT_COOKIE } from '../constants.ts';
import { projectIdSchema } from '../schemas.ts';

export async function selectedProjectId(): Promise<string | null> {
  const cookie = (await cookies()).get(PROJECT_COOKIE);
  if (cookie === undefined) return null;
  const parsed = projectIdSchema.safeParse(cookie.value);
  return parsed.success ? parsed.data : null;
}
