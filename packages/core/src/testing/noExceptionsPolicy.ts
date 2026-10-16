import type { PolicySnapshot } from '../types.ts';

export function noExceptionsPolicy(): Promise<PolicySnapshot> {
  return Promise.resolve({ generation: 0, exceptions: [] });
}
