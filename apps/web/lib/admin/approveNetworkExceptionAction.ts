'use server';

import { approveNetworkException } from '@openlisten/core';

import { actionOrigin } from '../auth/actionOrigin.ts';
import { currentActor } from '../auth/currentActor.ts';
import { stepUpProof } from '../auth/stepUpProof.ts';
import { networkAcknowledgementSchema, networkFormSchema } from '../schemas.ts';
import { serverAccounts } from '../server/serverAccounts.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverLogger } from '../server/serverLogger.ts';
import type { NetworkOutcome } from '../types.ts';
import { acknowledgesProposal } from './acknowledgesProposal.ts';
import { networkProposal } from './networkProposal.ts';
import { networkRisks } from './networkRisks.ts';
import { rangeSize } from './rangeSize.ts';

export async function approveNetworkExceptionAction(
  form: unknown,
  password: unknown,
  acknowledgement: unknown,
): Promise<NetworkOutcome> {
  if (!(await actionOrigin())) return { status: 'failed' };
  const actor = await currentActor();
  if (actor?.superAdmin !== true) return { status: 'forbidden' };
  const parsed = networkFormSchema.safeParse(form);
  const acknowledged = networkAcknowledgementSchema.safeParse(acknowledgement);
  if (!parsed.success || !acknowledged.success)
    return { status: 'invalid', keys: [] };
  const result = networkProposal(parsed.data);
  if ('keys' in result) return { status: 'invalid', keys: result.keys };
  const { proposal } = result;
  const risks = networkRisks(proposal);
  if (
    risks.length > 0 &&
    !acknowledgesProposal(acknowledged.data, proposal, risks)
  )
    return {
      status: 'confirm',
      proposal,
      risks,
      addresses: proposal.cidr === null ? null : rangeSize(proposal.cidr),
    };
  const proven = await stepUpProof(password);
  if (proven === null) return { status: 'password' };
  const outcome = await approveNetworkException(
    serverDb(),
    {
      scope: { kind: 'workspace', workspaceId: proposal.workspaceId },
      revision: proposal.revision,
      scheme: proposal.scheme,
      host: proposal.host,
      port: proposal.port,
      address: proposal.address,
      label: proposal.label,
      ...(proposal.cidr === null ? {} : { cidr: proposal.cidr }),
      ...(proposal.smtpTls === null ? {} : { smtpTls: proposal.smtpTls }),
    },
    new Date(),
    async (tx) => {
      const holder = await serverAccounts().stepUpHolds(
        proven.token,
        proven.proof,
        tx,
      );
      return holder?.superAdmin === true ? holder.userId : null;
    },
  );
  if (outcome.status === 'ok' || outcome.status === 'unchanged') {
    serverLogger().info(
      {
        actorUserId: proven.proof.userId,
        workspaceId: proposal.workspaceId,
        exceptionId: outcome.id,
        changed: outcome.status === 'ok',
      },
      'Network exception approved',
    );
    return { status: 'ok' };
  }
  return outcome.status === 'invalid'
    ? { status: 'invalid', keys: [] }
    : { status: outcome.status };
}
