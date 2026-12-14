import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // T11.03: self-contained server bundle for the container image
  // (apps/admin/Dockerfile). The tracing root is the monorepo root so
  // the standalone output keeps the apps/admin + packages/shared
  // layout; process.cwd() is the app directory for every supported
  // invocation (`pnpm --filter @etarkari/admin build`, turbo, the
  // Dockerfile).
  output: 'standalone',
  outputFileTracingRoot: `${process.cwd()}/../..`,
  transpilePackages: ['@etarkari/shared'],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          {
            key: 'Content-Security-Policy',
            value:
              "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
          },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
