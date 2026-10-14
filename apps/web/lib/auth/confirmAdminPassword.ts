import 'server-only';

import { authSettings } from './authSettings.ts';
import { clientAddress } from './clientAddress.ts';
import { passwordMatches } from './passwordMatches.ts';
import { releaseLoginAttempt } from './releaseLoginAttempt.ts';
import { reserveLoginAttempt } from './reserveLoginAttempt.ts';

export async function confirmAdminPassword(password: string): Promise<boolean> {
  const settings = authSettings();
  if (!settings.success) return false;
  const address = await clientAddress();
  if (!(await reserveLoginAttempt(address))) return false;
  if (!passwordMatches(password, settings.data.ADMIN_PASSWORD)) return false;
  await releaseLoginAttempt(address);
  return true;
}
