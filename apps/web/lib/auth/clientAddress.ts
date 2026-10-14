import 'server-only';

import { headers } from 'next/headers';

import { FORWARDED_FOR_HEADER } from '../constants.ts';
import { clientAddressSchema } from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';

export async function clientAddress(): Promise<string | null> {
  if (!serverConfig().TRUSTED_PROXY) return null;
  const forwarded = (await headers()).get(FORWARDED_FOR_HEADER);
  if (forwarded === null) return null;
  const last = forwarded.split(',').at(-1);
  if (last === undefined) return null;
  const parsed = clientAddressSchema.safeParse(last.trim());
  return parsed.success ? parsed.data : null;
}
