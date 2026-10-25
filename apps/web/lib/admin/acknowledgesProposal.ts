import type {
  NetworkAcknowledgement,
  NetworkProposal,
  NetworkRisk,
} from '../types.ts';

export function acknowledgesProposal(
  acknowledgement: NetworkAcknowledgement,
  proposal: NetworkProposal,
  risks: NetworkRisk[],
): boolean {
  if (acknowledgement === null) return false;
  const seen = acknowledgement.proposal;
  return (
    acknowledgement.risks.length === risks.length &&
    risks.every((risk) => acknowledgement.risks.includes(risk)) &&
    seen.workspaceId === proposal.workspaceId &&
    seen.revision === proposal.revision &&
    seen.label === proposal.label &&
    seen.scheme === proposal.scheme &&
    seen.host === proposal.host &&
    seen.port === proposal.port &&
    seen.address === proposal.address &&
    seen.cidr === proposal.cidr &&
    seen.smtpTls === proposal.smtpTls
  );
}
