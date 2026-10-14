import 'server-only';

import { redirect } from 'next/navigation';

import { LOGIN_PATH } from '../constants.ts';
import { signedIn } from './signedIn.ts';

export async function requireSession(): Promise<void> {
  if (!(await signedIn())) redirect(LOGIN_PATH);
}
