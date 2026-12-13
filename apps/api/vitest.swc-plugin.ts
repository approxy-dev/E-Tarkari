import swc from 'unplugin-swc';

/**
 * The SWC transform both Vitest configs use.
 *
 * Vitest transpiles with esbuild, which does NOT emit decorator metadata. NestJS
 * resolves every constructor dependency from that metadata, so under plain
 * esbuild an injected class silently becomes `Function` and the module graph
 * fails at boot with "Nest can't resolve dependencies".
 *
 * SWC is used so the dependency injection graph behaves the same way under test
 * as it does in the built application. Without this the integration and
 * module-graph tests would pass while proving nothing — and a broken
 * `import type` for an injected class would reach production.
 *
 * Shared between `vitest.config.ts` and `vitest.e2e.config.ts` rather than
 * copied: the e2e suites are the most dependent on fresh decorator metadata, and
 * a divergence there would fail in the confusing direction.
 */
export const swcPlugin = swc.vite({
  module: { type: 'es6' },
  jsc: {
    parser: { syntax: 'typescript', decorators: true },
    transform: { legacyDecorator: true, decoratorMetadata: true },
    target: 'es2022',
    // Keep class names: the emitted metadata stores a reference to the class,
    // and minifying renames would make error messages unreadable.
    keepClassNames: true,
  },
});
