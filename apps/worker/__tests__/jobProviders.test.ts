import { stoppedWork, type OutboundFetch } from '@openlisten/core';
import { testConfig } from '@openlisten/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { jobJev } from '../src/runtime/jobJev.ts';
import { admitted } from './fakes/admitted.ts';

describe('job-local Jev', () => {
  it('refuses to send once the job no longer owns its lease', async () => {
    const { config, limits } = testConfig({
      TYPESAFE_API_KEY: 'invented-typesafe-key',
    });
    const admission = admitted({ config, limits });
    if (admission.kind !== 'run') throw new Error('not admitted');
    const fetch = vi.fn<OutboundFetch>(() =>
      Promise.reject(new Error('should not be called')),
    );
    const owner = new AbortController();
    const jev = jobJev(
      { ...admission.runtime, credentialed: fetch },
      owner.signal,
    );
    if (jev === null) throw new Error('Jev not ready');
    owner.abort();
    const reason: unknown = await jev.classifier
      .classify({
        project: { name: 'Zuripay', description: 'payments app' },
        packs: [],
        text: 'invented post',
      })
      .catch((error: unknown) => error);
    expect(stoppedWork(reason)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});
