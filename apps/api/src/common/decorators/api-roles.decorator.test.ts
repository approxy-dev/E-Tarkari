import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import {
  API_ROLES_METADATA,
  ApiRoles,
  OPTIONAL_AUTH_METADATA,
  OptionalAuth,
} from './api-roles.decorator.js';
import { Public } from './public.decorator.js';
import { AnyRole, Roles } from './roles.decorator.js';

/**
 * The single-source claim (T2.14): `@Public`/`@Roles`/`@AnyRole` are
 * aliases over `@ApiRoles`, setting the one metadata value that both the
 * OpenAPI `x-roles` extension and the global guards read. If a future
 * edit gave one of them its own metadata key, enforcement and the
 * published document could drift — this file is where that fails.
 */

function metadataOf(decorator: MethodDecorator): unknown {
  class Probe {
    handler(): void {}
  }
  decorator(
    Probe.prototype,
    'handler',
    Object.getOwnPropertyDescriptor(Probe.prototype, 'handler'),
  );
  return Reflect.getMetadata(API_ROLES_METADATA, Probe.prototype.handler);
}

describe('audience decorators share one metadata source', () => {
  it('@Public() is exactly @ApiRoles("public")', () => {
    expect(metadataOf(Public())).toEqual(['public']);
    expect(metadataOf(Public())).toEqual(metadataOf(ApiRoles('public')));
  });

  it('@AnyRole() is exactly @ApiRoles("any")', () => {
    expect(metadataOf(AnyRole())).toEqual(['any']);
    expect(metadataOf(AnyRole())).toEqual(metadataOf(ApiRoles('any')));
  });

  it('@Roles(...) is exactly @ApiRoles(...) with the same list', () => {
    expect(metadataOf(Roles('admin', 'store_owner'))).toEqual(['admin', 'store_owner']);
    expect(metadataOf(Roles('admin', 'store_owner'))).toEqual(
      metadataOf(ApiRoles('admin', 'store_owner')),
    );
  });

  it('@OptionalAuth() sets only the auth-mode marker, never an audience', () => {
    class Probe {
      handler(): void {}
    }
    OptionalAuth()(
      Probe.prototype,
      'handler',
      Object.getOwnPropertyDescriptor(Probe.prototype, 'handler'),
    );
    expect(Reflect.getMetadata(OPTIONAL_AUTH_METADATA, Probe.prototype.handler)).toBe(true);
    expect(Reflect.getMetadata(API_ROLES_METADATA, Probe.prototype.handler)).toBeUndefined();
  });
});

describe('audience decorator misuse throws at definition time', () => {
  it('rejects an empty @Roles()', () => {
    expect(() => Roles()).toThrow(/at least one role/);
  });

  it('rejects an empty @ApiRoles()', () => {
    expect(() => ApiRoles()).toThrow(/at least one role/);
  });

  it('rejects combining public or any with a role', () => {
    expect(() => ApiRoles('public', 'admin')).toThrow(/excludes every other role/);
    expect(() => ApiRoles('any', 'admin')).toThrow(/already admits every role/);
  });

  it('rejects a repeated role', () => {
    expect(() => Roles('admin', 'admin')).toThrow(/repeats a role/);
  });

  it('rejects an unknown role smuggled past the types', () => {
    expect(() => ApiRoles('admins' as never)).toThrow(/is not a role/);
  });
});
