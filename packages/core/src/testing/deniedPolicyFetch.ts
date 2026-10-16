import { randomUUID } from 'node:crypto';

import { CLOUD_METADATA_ADDRESSES } from '../constants.ts';
import { createPolicyFetch } from '../network/createPolicyFetch.ts';
import type { DeniedPolicyFetch, OutboundPurpose } from '../types.ts';

const IPV4 = 4;

export function deniedPolicyFetch(purpose: OutboundPurpose): DeniedPolicyFetch {
  const resolved: string[] = [];
  const [denied] = CLOUD_METADATA_ADDRESSES;
  const fetch = createPolicyFetch({
    scope: { kind: 'workspace', workspaceId: randomUUID() },
    purpose,
    loadPolicy: () => Promise.resolve({ generation: 0, exceptions: [] }),
    resolve: (host) => {
      resolved.push(host);
      return Promise.resolve([{ address: denied, family: IPV4 }]);
    },
  });
  return { fetch, resolved };
}
