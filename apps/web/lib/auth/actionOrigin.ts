import 'server-only';

import { headers } from 'next/headers';

import { serverConfig } from '../server/serverConfig.ts';

export async function actionOrigin(): Promise<boolean> {
  const origin = (await headers()).get('origin');
  return origin === new URL(serverConfig().APP_URL).origin;
}
