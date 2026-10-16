import { policySnapshotSchema } from '../schemas.ts';
import type { OutboundScope, PolicySnapshot } from '../types.ts';
import { OutboundRefusedError } from './outboundRefusedError.ts';
import { sameScope } from './sameScope.ts';

export async function loadPolicySnapshot(
  scope: OutboundScope,
  loadPolicy: () => Promise<unknown>,
): Promise<PolicySnapshot> {
  const raw = await Promise.resolve()
    .then(() => loadPolicy())
    .catch(() => {
      throw new OutboundRefusedError(
        'policy',
        'the network policy could not be loaded',
      );
    });
  const parsed = policySnapshotSchema.safeParse(raw);
  if (
    !parsed.success ||
    !parsed.data.exceptions.every((exception) =>
      sameScope(exception.scope, scope),
    )
  )
    throw new OutboundRefusedError('policy', 'the network policy is not valid');
  return parsed.data;
}
