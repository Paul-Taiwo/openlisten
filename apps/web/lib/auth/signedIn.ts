import 'server-only';

import { currentActor } from './currentActor.ts';

export async function signedIn(): Promise<boolean> {
  const actor = await currentActor();
  return actor?.superAdmin === true;
}
