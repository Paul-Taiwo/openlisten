import type {
  Db,
  DbTransaction,
  OutboundFetch,
  OutboundPurpose,
  OutboundScope,
} from '../types.ts';
import { createPolicyFetch } from './createPolicyFetch.ts';
import { loadNetworkPolicy } from './loadNetworkPolicy.ts';

export function workspaceFetch(
  db: Db | DbTransaction,
  workspaceId: string,
  purpose: OutboundPurpose,
): OutboundFetch {
  const scope: OutboundScope = { kind: 'workspace', workspaceId };
  return createPolicyFetch({
    scope,
    loadPolicy: () => loadNetworkPolicy(db, scope),
    purpose,
  });
}
