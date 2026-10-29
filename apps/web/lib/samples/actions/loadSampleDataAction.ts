'use server';

import { loadSampleData } from '@openlisten/core';

import { logAccountFailure } from '../../accounts/logAccountFailure.ts';
import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { liveAuthority } from '../../auth/liveAuthority.ts';
import { sampleRequestSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { SampleOutcome } from '../../types.ts';

export async function loadSampleDataAction(
  workspaceId: string,
): Promise<SampleOutcome> {
  try {
    const admitted = await admitScopedAction(
      ['manage-project'],
      { workspaceId },
      sampleRequestSchema,
      {},
    );
    if (admitted.status !== 'admitted') return { status: 'refused' };
    const { context } = admitted;
    const projectId = await loadSampleData(serverDb(), {
      workspaceId: context.workspaceId,
      now: new Date(),
      authorize: (tx) => liveAuthority(context)(tx, ['manage-project']),
    });
    return projectId === null
      ? { status: 'refused' }
      : { status: 'ok', projectId };
  } catch (err) {
    logAccountFailure(err, 'sample-data');
    return { status: 'failed' };
  }
}
