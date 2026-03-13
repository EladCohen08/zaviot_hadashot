const path = require('path');

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@zaviot/db'],
  experimental: {
    serverComponentsExternalPackages: ['@prisma/client'],
  },
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.resolve.alias['@zaviot/db'] = path.join(__dirname, '../../packages/db/src/index.ts');
    }
    return config;
  },
};

module.exports = nextConfig;
