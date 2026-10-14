import 'server-only';

import { cookies } from 'next/headers';

import { DEFAULT_THEME, THEME_COOKIE } from '../constants.ts';
import { themeSchema } from '../schemas.ts';
import type { Theme } from '../types.ts';

export async function currentTheme(): Promise<Theme> {
  const cookie = (await cookies()).get(THEME_COOKIE);
  if (cookie === undefined) return DEFAULT_THEME;
  const parsed = themeSchema.safeParse(cookie.value);
  return parsed.success ? parsed.data : DEFAULT_THEME;
}
