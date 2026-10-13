import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: [
    '@openlisten/core',
    '@openlisten/llm',
    '@openlisten/mcp',
    '@openlisten/outputs',
    '@openlisten/sources',
  ],
};

export default nextConfig;
