import { destinationCallback } from '../../../../../../lib/oauth/destinationCallback.ts';
import { serverConfig } from '../../../../../../lib/server/serverConfig.ts';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const location = await destinationCallback(
    request.url,
    (await params).provider,
  );
  return new Response(null, {
    status: 303,
    headers: {
      Location: new URL(location, serverConfig().APP_URL).toString(),
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
