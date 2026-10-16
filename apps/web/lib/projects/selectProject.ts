'use server';

import { cookies } from 'next/headers';

import { authorizedScope } from '../auth/authorizedScope.ts';
import {
  HOME_PATH,
  PROJECT_COOKIE,
  PROJECT_TTL_SECONDS,
  WORKSPACE_COOKIE,
  WORKSPACE_TTL_SECONDS,
} from '../constants.ts';

export async function selectProject(projectId: string): Promise<boolean> {
  const context = await authorizedScope(['read'], { projectId });
  if (context === null) return false;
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
  return true;
}
