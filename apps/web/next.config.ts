import type { NextConfig } from 'next';

import { FRAME_HEADERS } from './lib/constants.ts';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers: () =>
    Promise.resolve([{ source: '/:path*', headers: FRAME_HEADERS }]),
  logging: {
    serverFunctions: false,
    incomingRequests: { ignore: [/^\/api\/destinations\/oauth\//] },
  },
  serverExternalPackages: ['pino', 'pino-pretty'],
  outputFileTracingIncludes: {
    '/*': ['../../packs/**/*.yaml', '../../packs/**/*.yml'],
  },
  transpilePackages: [
    '@openlisten/core',
    '@openlisten/llm',
    '@openlisten/mcp',
    '@openlisten/outputs',
    '@openlisten/sources',
  ],
};

export default nextConfig;
