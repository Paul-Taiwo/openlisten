import { getAccountExport } from '../../../lib/accounts/queries/getAccountExport.ts';
import { ACCOUNT_EXPORT_FILE } from '../../../lib/constants.ts';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const data = await getAccountExport(new Date());
  if (data === null)
    return new Response(null, {
      status: 401,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${ACCOUNT_EXPORT_FILE}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
