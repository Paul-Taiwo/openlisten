import type { z } from 'zod';

import {
  LINEAR_API_URL,
  LINEAR_REJECTION_CODES,
  LINEAR_REJECTION_TYPES,
} from '../constants.ts';
import { checkOutputResponse } from '../http/checkOutputResponse.ts';
import { fetchOutput } from '../http/fetchOutput.ts';
import { OutputRejectedError } from '../http/outputRejectedError.ts';
import { linearEnvelopeSchema } from '../schemas.ts';
import type { LinearOutputConfig, OutputOptions } from '../types.ts';

export async function linearRequest<T>(
  output: LinearOutputConfig,
  query: string,
  variables: Record<string, unknown>,
  schema: z.ZodType<T>,
  options: OutputOptions,
): Promise<T> {
  const response = await fetchOutput(
    LINEAR_API_URL,
    {
      method: 'POST',
      headers: {
        Authorization: output.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    },
    options,
  );
  if (response.status !== 400) checkOutputResponse(response);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    checkOutputResponse(response);
    throw new Error('Linear returned malformed JSON');
  }
  const parsed = linearEnvelopeSchema.safeParse(body);
  if (!parsed.success) {
    checkOutputResponse(response);
    throw new Error('Linear returned a malformed GraphQL response');
  }
  const errors = parsed.data.errors ?? [];
  if (
    errors.some(
      (error) =>
        error.extensions?.code === 'RATELIMITED' ||
        error.extensions?.type === 'ratelimited',
    )
  ) {
    throw new Error('Linear rate limited the request');
  }
  checkOutputResponse(response);
  if (errors.length > 0) {
    const statuses = errors.map(
      (error) =>
        LINEAR_REJECTION_CODES.get(error.extensions?.code ?? '') ??
        LINEAR_REJECTION_TYPES.get(error.extensions?.type ?? ''),
    );
    if (statuses.every((status) => status !== undefined)) {
      throw new OutputRejectedError(statuses[0] ?? 400, { cause: null });
    }
    throw new Error('Linear GraphQL request failed');
  }
  return schema.parse(parsed.data.data);
}
