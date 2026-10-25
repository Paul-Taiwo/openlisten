import type { NetworkForm, NetworkProposal } from '../types.ts';

export function proposalForm(proposal: NetworkProposal): NetworkForm {
  return {
    workspaceId: proposal.workspaceId,
    revision: proposal.revision,
    label: proposal.label,
    scheme: proposal.scheme,
    host: proposal.host,
    port: String(proposal.port),
    address: proposal.address,
    cidr: proposal.cidr ?? '',
    smtpTls: proposal.smtpTls ?? '',
  };
}
