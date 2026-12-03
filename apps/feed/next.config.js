const path = require('node:path');

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Inline the one small stylesheet (~7 KB gzip) instead of a render-blocking request.
  experimental: { inlineCss: true },
  transpilePackages: ['@zaviot/db'],
  serverExternalPackages: ['@prisma/client'],
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.resolve.alias['@zaviot/db'] = path.join(__dirname, '../../packages/db/src/index.ts');
    }
    return config;
  },
};

module.exports = nextConfig;
