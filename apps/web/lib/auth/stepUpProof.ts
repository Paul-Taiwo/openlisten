import 'server-only';

import type { StepUpProof } from '@openlisten/core';
import { cookies } from 'next/headers';

import { SESSION_COOKIE } from '../constants.ts';
import { passwordSchema } from '../schemas.ts';
import { serverAccounts } from '../server/serverAccounts.ts';
import type { ProvenStepUp } from '../types.ts';
import { clientAddress } from './clientAddress.ts';

export async function stepUpProof(
  password: unknown,
): Promise<ProvenStepUp | null> {
  const parsed = passwordSchema.safeParse(password);
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!parsed.success || token === undefined) return null;
  const proof: StepUpProof | null = await serverAccounts().proveStepUp(
    token,
    parsed.data,
    await clientAddress(),
  );
  return proof === null ? null : { token, proof };
}
