import { networkExceptionApprovalSchema } from '@openlisten/core';

import { NETWORK_FORM_KEYS } from '../constants.ts';
import type {
  NetworkForm,
  NetworkFormKey,
  NetworkProposalResult,
} from '../types.ts';

function formKeys(key: PropertyKey | undefined): NetworkFormKey[] {
  const named = key === 'scope' ? 'workspaceId' : key;
  const found = NETWORK_FORM_KEYS.find((candidate) => candidate === named);
  return found === undefined ? [] : [found];
}

export function networkProposal(form: NetworkForm): NetworkProposalResult {
  const cidr = form.cidr.trim();
  const parsed = networkExceptionApprovalSchema.safeParse({
    scope: { kind: 'workspace', workspaceId: form.workspaceId },
    revision: form.revision,
    scheme: form.scheme,
    host: form.host.trim(),
    port: Number(form.port),
    address: form.address.trim(),
    label: form.label,
    ...(cidr === '' ? {} : { cidr }),
    ...(form.smtpTls === '' ? {} : { smtpTls: form.smtpTls }),
  });
  if (!parsed.success)
    return {
      keys: [
        ...new Set(
          parsed.error.issues.flatMap(({ path }) => formKeys(path[0])),
        ),
      ],
    };
  const { data } = parsed;
  if (data.scope.kind !== 'workspace') return { keys: ['workspaceId'] };
  return {
    proposal: {
      workspaceId: data.scope.workspaceId,
      revision: data.revision,
      label: data.label,
      scheme: data.scheme,
      host: data.host,
      port: data.port,
      address: data.address,
      cidr: data.cidr ?? null,
      smtpTls: data.smtpTls ?? null,
    },
  };
}
