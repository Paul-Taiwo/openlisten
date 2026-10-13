import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['pino', 'pino-pretty'],
  transpilePackages: [
    '@openlisten/core',
    '@openlisten/llm',
    '@openlisten/mcp',
    '@openlisten/outputs',
    '@openlisten/sources',
  ],
};

export default nextConfig;
