import type { NextConfig } from 'next';

/**
 * Dev-only: allow Next internal/HMR requests when the dev server is opened
 * from another device on the LAN (phone testing against the PC, Tailscale).
 * Without this Next warns today and will block in a future major version.
 * Private ranges only: 192.168/16, 10/8, 172.16/12, Tailscale 100.64/10.
 * Defining the list switches Next from warn to block for non-matching
 * origins, so the ranges must stay complete. No effect in production.
 */
const allowedDevOrigins = [
  '192.168.*.*',
  '10.*.*.*',
  ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*.*`),
  ...Array.from({ length: 64 }, (_, i) => `100.${64 + i}.*.*`),
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  allowedDevOrigins,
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
            value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
          },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
