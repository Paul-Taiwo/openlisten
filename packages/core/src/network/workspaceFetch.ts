import type { OutboundFetch, OutboundPurpose } from '../types.ts';
import { createPolicyFetch } from './createPolicyFetch.ts';
import { noExceptionsPolicy } from './noExceptionsPolicy.ts';

export function workspaceFetch(
  workspaceId: string,
  purpose: OutboundPurpose,
): OutboundFetch {
  return createPolicyFetch({
    scope: { kind: 'workspace', workspaceId },
    loadPolicy: noExceptionsPolicy,
    purpose,
  });
}
