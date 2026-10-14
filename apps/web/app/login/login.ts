'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { authSettings } from '../../lib/auth/authSettings.ts';
import { clientAddress } from '../../lib/auth/clientAddress.ts';
import { passwordMatches } from '../../lib/auth/passwordMatches.ts';
import { releaseLoginAttempt } from '../../lib/auth/releaseLoginAttempt.ts';
import { reserveLoginAttempt } from '../../lib/auth/reserveLoginAttempt.ts';
import { sessionVersion } from '../../lib/auth/sessionVersion.ts';
import { signSession } from '../../lib/auth/signSession.ts';
import {
  ADMIN_PASSWORD_MIN_LENGTH,
  HOME_PATH,
  HTTPS_PROTOCOL,
  LOGIN_WINDOW_MINUTES,
  PLACEHOLDER_PASSWORD,
  SESSION_COOKIE,
  SESSION_SECRET_MIN_LENGTH,
  SESSION_TTL_SECONDS,
} from '../../lib/constants.ts';
import { loginFormSchema } from '../../lib/schemas.ts';
import { serverConfig } from '../../lib/server/serverConfig.ts';
import type { LoginState } from '../../lib/types.ts';

export async function login(
  previous: LoginState,
  form: FormData,
): Promise<LoginState> {
  const settings = authSettings();
  if (!settings.success) {
    return {
      error: `Set ADMIN_PASSWORD (at least ${String(ADMIN_PASSWORD_MIN_LENGTH)} characters, not ${PLACEHOLDER_PASSWORD}) and SESSION_SECRET (at least ${String(SESSION_SECRET_MIN_LENGTH)}) in .env, then restart.`,
    };
  }
  const address = await clientAddress();
  if (!(await reserveLoginAttempt(address))) {
    return {
      error: `Too many attempts. Wait ${String(LOGIN_WINDOW_MINUTES)} minutes and try again.`,
    };
  }
  const parsed = loginFormSchema.safeParse({ password: form.get('password') });
  if (
    !parsed.success ||
    !passwordMatches(parsed.data.password, settings.data.ADMIN_PASSWORD)
  ) {
    return { error: 'That password is wrong.' };
  }
  await releaseLoginAttempt(address);
  (await cookies()).set(
    SESSION_COOKIE,
    await signSession(settings.data.SESSION_SECRET, await sessionVersion()),
    {
      httpOnly: true,
      secure: new URL(serverConfig().APP_URL).protocol === HTTPS_PROTOCOL,
      sameSite: 'lax',
      path: HOME_PATH,
      maxAge: SESSION_TTL_SECONDS,
    },
  );
  redirect(HOME_PATH);
}
