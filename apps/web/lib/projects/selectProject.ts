'use server';

import { cookies } from 'next/headers';

import { requireSession } from '../auth/requireSession.ts';
import {
  HOME_PATH,
  PROJECT_COOKIE,
  PROJECT_TTL_SECONDS,
} from '../constants.ts';
import { projectIdSchema } from '../schemas.ts';

export async function selectProject(projectId: string): Promise<void> {
  await requireSession();
  (await cookies()).set(PROJECT_COOKIE, projectIdSchema.parse(projectId), {
    httpOnly: true,
    sameSite: 'lax',
    path: HOME_PATH,
    maxAge: PROJECT_TTL_SECONDS,
  });
}
