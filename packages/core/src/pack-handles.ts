import { z } from 'zod';

import type { BudgetGuard } from './budgets.ts';
import { type RegionPack, xHandleSchema } from './packs.ts';

const X_MAX_USERS_PER_LOOKUP = 100;
const responseSchema = z
  .object({
    data: z
      .array(
        z.object({
          id: z.string().regex(/^\d{1,19}$/),
          username: xHandleSchema,
        }),
      )
      .optional(),
    errors: z.array(z.unknown()).optional(),
  })
  .refine(
    (value) => value.data !== undefined || (value.errors?.length ?? 0) > 0,
    'Expected user data or lookup errors',
  )
  .transform((value) => ({ ...value, data: value.data ?? [] }));
export interface HandleCheckOptions {
  bearerToken: string;
  pricePerUserRead: number;
  timeoutMs: number;
  budget: BudgetGuard;
  fetch?: typeof globalThis.fetch;
}
export interface HandleCheckResult {
  checked: number;
  costUsd: number;
}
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
  const fetch = options.fetch ?? globalThis.fetch;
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
      await reservation.settle(worstCase, queryKey);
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
        await reservation.settle(worstCase, queryKey);
        throw new Error(
          'Ambiguous X lookup response; worst-case spend recorded',
          { cause },
        );
      }
      await reservation.release();
      throw new Error(
        `X handle lookup failed (HTTP ${String(response.status)})`,
      );
    }
    let users: z.infer<typeof responseSchema>;
    try {
      users = responseSchema.parse(await response.json());
      const names = users.data.map((user) => user.username.toLowerCase());
      if (
        users.data.length > batch.length ||
        new Set(names).size !== names.length ||
        names.some((name) => !batch.includes(name))
      )
        throw new Error('X returned unexpected users');
    } catch (cause) {
      await reservation.settle(worstCase, queryKey);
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
