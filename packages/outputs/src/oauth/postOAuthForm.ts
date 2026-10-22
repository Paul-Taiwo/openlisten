import { OAUTH_RESPONSE_MAX_BYTES } from '../constants.ts';
import { fetchOutput } from '../http/fetchOutput.ts';
import { ProviderUnavailableError } from '../http/providerUnavailableError.ts';
import { readBoundedJson } from '../http/readBoundedJson.ts';
import type { OutputOptions } from '../types.ts';

export async function postOAuthForm(
  url: string,
  form: Record<string, string>,
  basic: { clientId: string; clientSecret: string } | null,
  options: OutputOptions,
): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  if (basic !== null)
    headers.Authorization = `Basic ${Buffer.from(
      `${encodeURIComponent(basic.clientId)}:${encodeURIComponent(basic.clientSecret)}`,
    ).toString('base64')}`;
  const response = await fetchOutput(
    url,
    { method: 'POST', headers, body: new URLSearchParams(form).toString() },
    options,
  );
  if (response.status === 429 || response.status >= 500) {
    await response.body?.cancel();
    throw new ProviderUnavailableError(response.status);
  }
  return {
    status: response.status,
    body: await readBoundedJson(response, OAUTH_RESPONSE_MAX_BYTES),
  };
}
