'use server';

import { cookies } from 'next/headers';

import { actionScope } from '../auth/actionScope.ts';
import {
  HOME_PATH,
  PROJECT_COOKIE,
  PROJECT_TTL_SECONDS,
  WORKSPACE_COOKIE,
  WORKSPACE_TTL_SECONDS,
} from '../constants.ts';

export async function selectProject(projectId: string): Promise<void> {
  const context = await actionScope(['read'], { projectId });
  if (context === null) return;
  const jar = await cookies();
  const options = { httpOnly: true, sameSite: 'lax' as const, path: HOME_PATH };
  jar.set(WORKSPACE_COOKIE, context.workspaceId, {
    ...options,
    maxAge: WORKSPACE_TTL_SECONDS,
  });
  jar.set(PROJECT_COOKIE, projectId, {
    ...options,
    maxAge: PROJECT_TTL_SECONDS,
  });
}
