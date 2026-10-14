import 'server-only';

import { authSettingsSchema } from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';

export function authSettings() {
  return authSettingsSchema.safeParse(serverConfig());
}
