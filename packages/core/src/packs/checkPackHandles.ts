import { z } from 'zod';

import { X_MAX_USERS_PER_LOOKUP } from '../constants.ts';
import { refusedBeforeDispatch } from '../network/refusedBeforeDispatch.ts';
import { handleLookupResponseSchema } from '../schemas.ts';
import type {
  HandleCheckOptions,
  HandleCheckResult,
  RegionPack,
} from '../types.ts';

export async function checkPackHandles(
  packs: RegionPack[],
  options: HandleCheckOptions,
): Promise<HandleCheckResult> {
  const handles = [
    ...new Set(
      packs.flatMap((pack) =>
        Object.values(pack.watchlists).flatMap((group) =>
          group.map((entry) => entry.handle.toLowerCase()),
        ),
      ),
    ),
  ].sort();
  const { fetch } = options;
  const missing: string[] = [];
  let costUsd = 0;
  for (let index = 0; index < handles.length; index += X_MAX_USERS_PER_LOOKUP) {
    const batch = handles.slice(index, index + X_MAX_USERS_PER_LOOKUP);
    const worstCase = batch.length * options.pricePerUserRead;
    const reservation = await options.budget.reserve(worstCase);
    const queryKey = 'packs:check-handles';
    const url = new URL('https://api.x.com/2/users/by');
    url.searchParams.set('usernames', batch.join(','));
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { Authorization: `Bearer ${options.bearerToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (cause) {
      if (refusedBeforeDispatch(cause)) {
        await reservation.closeAfterFailure(
          cause,
          0,
          queryKey,
          'x-handle-lookup',
        );
        throw new Error('X handle lookup was refused before sending', {
          cause,
        });
      }
      await reservation.closeAfterFailure(
        cause,
        worstCase,
        queryKey,
        'x-handle-lookup',
      );
      throw new Error('X handle lookup failed; worst-case spend recorded', {
        cause,
      });
    }
    if (!response.ok) {
      try {
        const body = z
          .object({ data: z.array(z.unknown()).optional() })
          .parse(await response.json());
        if (body.data?.length) throw new Error('Users in an error response');
      } catch (cause) {
        await reservation.closeAfterFailure(
          cause,
          worstCase,
          queryKey,
          'x-handle-lookup',
        );
        throw new Error(
          'Ambiguous X lookup response; worst-case spend recorded',
          { cause },
        );
      }
      const failure = new Error(
        `X handle lookup failed (HTTP ${String(response.status)})`,
      );
      await reservation.closeAfterFailure(
        failure,
        0,
        queryKey,
        'x-handle-lookup',
      );
      throw failure;
    }
    let users: z.infer<typeof handleLookupResponseSchema>;
    try {
      users = handleLookupResponseSchema.parse(await response.json());
      const names = users.data.map((user) => user.username.toLowerCase());
      if (
        users.data.length > batch.length ||
        new Set(names).size !== names.length ||
        names.some((name) => !batch.includes(name))
      )
        throw new Error('X returned unexpected users');
    } catch (cause) {
      await reservation.closeAfterFailure(
        cause,
        worstCase,
        queryKey,
        'x-handle-lookup',
      );
      throw new Error(
        'Invalid X handle lookup response; worst-case spend recorded',
        { cause },
      );
    }
    const actual = users.data.length * options.pricePerUserRead;
    await reservation.settle(actual, queryKey);
    costUsd += actual;
    const found = new Set(
      users.data.map((user) => user.username.toLowerCase()),
    );
    missing.push(...batch.filter((handle) => !found.has(handle)));
  }
  if (missing.length)
    throw new Error(
      `Missing or suspended X watchlist handles: ${missing.join(', ')}`,
    );
  return { checked: handles.length, costUsd };
}
