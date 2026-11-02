import type { LinearBinding, LinearClaim } from '../types.ts';

export function connectedLinearBinding(
  binding: LinearBinding,
): LinearClaim['binding'] | null {
  const { connectionId, applicationId, generation, revision } = binding;
  const { applicationRevision } = binding;
  if (
    connectionId === null ||
    applicationId === null ||
    generation === null ||
    revision === null ||
    applicationRevision === null
  )
    return null;
  return {
    ...binding,
    connectionId,
    applicationId,
    generation,
    revision,
    applicationRevision,
  };
}
