import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@etarkari/shared/enums';
import { describe, expect, it } from 'vitest';
import { OptionalAuth } from '../decorators/api-roles.decorator.js';
import { Public } from '../decorators/public.decorator.js';
import { AnyRole, Roles } from '../decorators/roles.decorator.js';
import { RolesGuard } from './roles.guard.js';

/**
 * The global authorization guard (T2.14). The case that matters most is
 * the first one: a route whose author forgot the audience declaration is
 * 403 for everyone, so the omission is found in development instead of
 * shipping as a route every signed-in user can reach.
 *
 * Real decorators on real classes with a real `Reflector`: the metadata
 * read here is the same value the OpenAPI document publishes as
 * `x-roles`, which is the single-source-of-truth claim under test.
 */

class AdminController {
  @Roles('admin')
  handler(): void {}
}

class ConsoleController {
  @Roles('admin', 'store_owner', 'store_staff')
  handler(): void {}
}

class AnyController {
  @AnyRole()
  handler(): void {}
}

class PublicController {
  @Public()
  handler(): void {}
}

class OptionalController {
  @Roles('admin', 'store_owner', 'store_staff')
  @OptionalAuth()
  handler(): void {}
}

class UndeclaredController {
  handler(): void {}
}

@Roles('admin')
class ClassRolesController {
  handler(): void {}

  @Public()
  open(): void {}
}

function contextFor(
  controller: typeof AdminController,
  user: { id: string; role: UserRole; sessionId: string } | undefined,
  handlerName: 'handler' | 'open' = 'handler',
) {
  const request: { headers: Record<string, string>; user?: unknown } = { headers: {}, user };
  const context = {
    getType: () => 'http',
    getHandler: () => controller.prototype[handlerName],
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return context;
}

const as = (role: UserRole) => ({ id: 'user-1', role, sessionId: 'family-1' });

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  it('refuses an authenticated caller on a route with no declaration (fail closed)', () => {
    expect(() => guard.canActivate(contextFor(UndeclaredController, as('admin')))).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', statusCode: 403 }),
    );
  });

  it('refuses an anonymous caller on a route with no declaration', () => {
    expect(() => guard.canActivate(contextFor(UndeclaredController, undefined))).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', statusCode: 403 }),
    );
  });

  it('allows a public route anonymously', () => {
    expect(guard.canActivate(contextFor(PublicController, undefined))).toBe(true);
  });

  it.each(['admin', 'store_owner', 'store_staff', 'customer', 'rider'] as const)(
    'allows %s on an @AnyRole() route',
    (role) => {
      expect(guard.canActivate(contextFor(AnyController, as(role)))).toBe(true);
    },
  );

  it('answers 401, not 403, when an @AnyRole() route somehow has no user', () => {
    // JwtAuthGuard normally refuses first; this is the guard-order-broken
    // backstop, and 401 is the answer that sends the client to sign in.
    expect(() => guard.canActivate(contextFor(AnyController, undefined))).toThrow(
      expect.objectContaining({ code: 'UNAUTHORIZED', statusCode: 401 }),
    );
  });

  it('allows a listed role and refuses an unlisted one with 403', () => {
    expect(guard.canActivate(contextFor(AdminController, as('admin')))).toBe(true);
    expect(() => guard.canActivate(contextFor(AdminController, as('customer')))).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', statusCode: 403 }),
    );
  });

  it.each(['admin', 'store_owner', 'store_staff'] as const)(
    'allows %s on a console-audience route',
    (role) => {
      expect(guard.canActivate(contextFor(ConsoleController, as(role)))).toBe(true);
    },
  );

  it.each(['customer', 'rider'] as const)('refuses %s on a console-audience route', (role) => {
    expect(() => guard.canActivate(contextFor(ConsoleController, as(role)))).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', statusCode: 403 }),
    );
  });

  it('inherits a class-level @Roles()', () => {
    expect(guard.canActivate(contextFor(ClassRolesController, as('admin')))).toBe(true);
    expect(() => guard.canActivate(contextFor(ClassRolesController, as('rider')))).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' }),
    );
  });

  it('lets a handler declaration override the class one, as the document does', () => {
    expect(guard.canActivate(contextFor(ClassRolesController, undefined, 'open'))).toBe(true);
  });

  describe('@OptionalAuth() routes (enrollment)', () => {
    it('allows the anonymous purpose-token form through to the service', () => {
      expect(guard.canActivate(contextFor(OptionalController, undefined))).toBe(true);
    });

    it('still enforces the audience on a presented session', () => {
      expect(guard.canActivate(contextFor(OptionalController, as('store_owner')))).toBe(true);
      expect(() => guard.canActivate(contextFor(OptionalController, as('customer')))).toThrow(
        expect.objectContaining({ code: 'FORBIDDEN', statusCode: 403 }),
      );
    });
  });

  it('refuses a non-HTTP context rather than waving it through', () => {
    const context = { getType: () => 'rpc' } as unknown as ExecutionContext;
    expect(guard.canActivate(context)).toBe(false);
  });
});
