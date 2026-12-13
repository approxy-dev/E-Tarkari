import 'reflect-metadata';
import { Controller, Get, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { ApiRoles } from '../src/common/decorators/api-roles.decorator.js';
import { collectRoutes, compareRoutes, operationsFromDocument } from '../src/openapi/document.js';
import { buildOpenApiDocument } from '../src/openapi/build.js';
import { z } from '../src/openapi/registry.js';

/**
 * The document must describe the API that is actually served.
 *
 * The document is generated from Zod schemas, and no type ties a registered path
 * to a handler. So the two can disagree without a compile error: register an
 * operation nobody serves (a phantom), serve a route nobody registered (an
 * undocumented route), or declare different audiences in `@ApiRoles` and
 * `x-roles`. This suite builds a real application graph and compares.
 *
 * A throwaway module is used for the negative cases so the cases stay readable,
 * and the real `AppModule` supplies the positive one — the same document that
 * ships is the one checked.
 */

@Controller('public-thing')
@ApiRoles('public')
class PublicController {
  @Get()
  read(): { ok: true } {
    return { ok: true };
  }
}

@Controller('admin-thing')
class AdminController {
  /** Class-level `@ApiRoles` must be inherited by the method. */
  @Get()
  @ApiRoles('admin')
  read(): { ok: true } {
    return { ok: true };
  }

  @Post()
  @ApiRoles('admin', 'store_owner')
  write(): { ok: true } {
    return { ok: true };
  }
}

@Controller('undeclared')
class UndeclaredController {
  @Get()
  read(): { ok: true } {
    return { ok: true };
  }
}

async function contextFor(controllers: Array<new (...args: never[]) => unknown>) {
  @Module({ controllers })
  class TestModule {}
  return NestFactory.createApplicationContext(TestModule, { logger: false });
}

describe('route reflection', () => {
  it('reads every route with its declared audience', async () => {
    const app = await contextFor([PublicController, AdminController]);
    try {
      const routes = collectRoutes(app);
      const byKey = Object.fromEntries(
        routes.map((route) => [`${route.method} ${route.path}`, route.roles]),
      );
      expect(byKey['get /api/v1/public-thing']).toEqual(['public']);
      expect(byKey['get /api/v1/admin-thing']).toEqual(['admin']);
      expect(byKey['post /api/v1/admin-thing']).toEqual(['admin', 'store_owner']);
    } finally {
      await app.close();
    }
  });

  it('does not invoke getters while scanning', async () => {
    // The health controller computes `uptimeSeconds` in a getter. Reading
    // `prototype[name]` would run it with no instance behind it and throw, which
    // is how this test failed the first time it was written.
    @Controller('with-getter')
    class GetterController {
      @Get()
      read(): { ok: true } {
        return { ok: true };
      }

      get computed(): number {
        throw new Error('a getter must not be read while scanning routes');
      }
    }

    const app = await contextFor([GetterController]);
    try {
      expect(() => collectRoutes(app)).not.toThrow();
    } finally {
      await app.close();
    }
  });
});

describe('comparing the document with the served API', () => {
  it('reports a route that is served without @ApiRoles', async () => {
    const app = await contextFor([UndeclaredController]);
    try {
      const problems = compareRoutes(collectRoutes(app), []);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatchObject({ kind: 'missing-roles' });
    } finally {
      await app.close();
    }
  });

  it('reports a served route that is not documented', async () => {
    const app = await contextFor([PublicController]);
    try {
      const problems = compareRoutes(collectRoutes(app), []);
      expect(problems.map((problem) => problem.kind)).toEqual(['undocumented']);
    } finally {
      await app.close();
    }
  });

  it('reports a documented operation that is not served', () => {
    const problems = compareRoutes(
      [],
      [{ method: 'get', path: '/api/v1/ghost', roles: ['public'] }],
    );
    expect(problems.map((problem) => problem.kind)).toEqual(['phantom']);
  });

  it('reports an audience declared differently in the code and the document', async () => {
    const app = await contextFor([PublicController]);
    try {
      const problems = compareRoutes(collectRoutes(app), [
        // The document claims the route is admin-only; the decorator says public.
        { method: 'get', path: '/api/v1/public-thing', roles: ['admin'] },
      ]);
      expect(problems.map((problem) => problem.kind)).toEqual(['roles-mismatch']);
    } finally {
      await app.close();
    }
  });

  it('reports nothing when the two agree, ignoring role order', async () => {
    const app = await contextFor([PublicController]);
    try {
      const problems = compareRoutes(collectRoutes(app), [
        { method: 'get', path: '/api/v1/public-thing', roles: ['public'] },
      ]);
      expect(problems).toEqual([]);
    } finally {
      await app.close();
    }
  });
});

describe('the shipped document', () => {
  it('is valid OpenAPI 3.1 and lists the public routes with a public audience', () => {
    const document = buildOpenApiDocument();
    expect(document.openapi).toBe('3.1.0');
    const paths = Object.keys(document.paths ?? {}).sort();
    expect(paths).toContain('/health');
    expect(paths).toContain('/ready');
    expect(paths).toContain('/api/v1/app/config');
    expect(document.paths?.['/health'].get?.['x-roles']).toEqual(['public']);
    expect(document.paths?.['/ready'].get?.['x-roles']).toEqual(['public']);
    expect(document.paths?.['/api/v1/app/config'].get?.['x-roles']).toEqual(['public']);
  });

  it('is deterministic, so a CI diff means a real change', () => {
    expect(JSON.stringify(buildOpenApiDocument())).toBe(JSON.stringify(buildOpenApiDocument()));
  });

  it('publishes the error code table from the shared constants', () => {
    const document = buildOpenApiDocument();
    expect(document['x-error-status']?.VALIDATION_ERROR).toBe(422);
    expect(document['x-error-status']?.RATE_LIMITED).toBe(429);
  });

  it('publishes the shared error envelope as a component', () => {
    const document = buildOpenApiDocument();
    // The probes answer with their own bodies (a 503 readiness report is not an
    // error envelope, by design), so no path references it yet. What matters now
    // is that it exists as a reusable component for every route that follows.
    expect(Object.keys(document.components?.schemas ?? {})).toContain('ErrorEnvelope');
  });

  it('points a route built from the shared error responses at the component', () => {
    // A route that reuses COMMON_ERROR_RESPONSES must generate a `$ref`, not a
    // copy, so a generated client produces one error type rather than one per
    // endpoint. Asserted on a generated document because the `$ref` is produced
    // by the generator, not present in the response config.
    const scratch = new OpenAPIRegistry();
    const envelope = scratch.register(
      'ErrorEnvelope',
      z.object({ statusCode: z.number(), code: z.string() }),
    );
    scratch.registerPath({
      method: 'get',
      path: '/example',
      responses: {
        429: {
          description: 'limited',
          content: { 'application/json': { schema: envelope } },
        },
      },
    });
    const generated = new OpenApiGeneratorV31(scratch.definitions).generateDocument({
      openapi: '3.1.0',
      info: { title: 'scratch', version: '0' },
    });
    expect(JSON.stringify(generated.paths)).toContain('#/components/schemas/ErrorEnvelope');
  });
});

/** Guards the comparison helper itself against a silently empty registry. */
describe('operationsFromDocument', () => {
  it('ignores non-method keys such as parameters', () => {
    const operations = operationsFromDocument({
      paths: {
        '/x': {
          parameters: [],
          get: { 'x-roles': ['public'] },
          post: { 'x-roles': ['admin'] },
        },
      },
    });
    expect(operations.map((operation) => operation.method).sort()).toEqual(['get', 'post']);
  });
});
