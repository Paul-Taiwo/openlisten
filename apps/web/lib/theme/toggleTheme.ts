'use server';

import { cookies } from 'next/headers';

import { actionOrigin } from '../auth/actionOrigin.ts';
import { HOME_PATH, THEME_COOKIE, THEME_TTL_SECONDS } from '../constants.ts';
import { currentTheme } from './currentTheme.ts';

export async function toggleTheme(): Promise<void> {
  if (!(await actionOrigin())) return;
  const next = (await currentTheme()) === 'dark' ? 'light' : 'dark';
  (await cookies()).set(THEME_COOKIE, next, {
    sameSite: 'lax',
    path: HOME_PATH,
    maxAge: THEME_TTL_SECONDS,
  });
}
