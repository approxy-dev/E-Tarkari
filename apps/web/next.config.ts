import type { NextConfig } from 'next';

/**
 * Image hosts (T8.03): API image fields are either relative upload URLs
 * (`/api/v1/uploads/<key>`, local storage adapter — absolutised against
 * the API origin by `resolveImageUrl`) or absolute URLs under the S3
 * public base. `next/image` therefore allowlists exactly those two
 * origins, derived from the same env the app reads, instead of a wildcard
 * that would turn the image optimizer into an open proxy. Changing
 * either env requires a rebuild, as with every NEXT_PUBLIC_ value.
 */
function imageRemotePatterns(): NonNullable<NextConfig['images']>['remotePatterns'] {
  const patterns: NonNullable<NextConfig['images']>['remotePatterns'] = [];
  const add = (raw: string | undefined, pathname: string) => {
    if (!raw) return;
    try {
      const url = new URL(raw.replace(/\/api\/v1\/?$/, ''));
      patterns.push({
        protocol: url.protocol.replace(':', '') as 'http' | 'https',
        hostname: url.hostname,
        ...(url.port ? { port: url.port } : {}),
        pathname,
      });
    } catch {
      // A malformed env fails loudly elsewhere (every API call); the
      // image allowlist simply stays narrower.
    }
  };
  add(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000', '/api/v1/uploads/**');
  // System default images live on the same API origin (docs/default-images.md).
  add(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000', '/api/v1/default-images/**');
  add(process.env.NEXT_PUBLIC_IMAGE_BASE_URL, '/**');
  return patterns;
}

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
  // (apps/web/Dockerfile). The tracing root is the monorepo root so the
  // standalone output keeps the apps/web + packages/shared layout;
  // process.cwd() is the app directory for every supported invocation
  // (`pnpm --filter @etarkari/web build`, turbo, the Dockerfile).
  output: 'standalone',
  outputFileTracingRoot: `${process.cwd()}/../..`,
  transpilePackages: ['@etarkari/shared'],
  poweredByHeader: false,
  images: { remotePatterns: imageRemotePatterns() },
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
