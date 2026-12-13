import 'reflect-metadata';
import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { API_ROLES_METADATA } from '../../common/decorators/api-roles.decorator.js';
import { RATE_LIMIT_METADATA } from '../../common/decorators/rate-limit.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { DevicesController } from './devices.controller.js';

/**
 * The T2.16 route declarations. The drift test proves the document matches
 * the declarations; this file pins that the declarations are the intended
 * ones — a `PUT /me/devices` accidentally declared `customer` would pass
 * drift with a matching document and lock riders out of push.
 */

type Handler = (...args: never[]) => unknown;

function handlerOf(controller: object, name: string): Handler {
  return (controller as Record<string, Handler>)[name] as Handler;
}

function rolesOf(controller: object, name: string): unknown {
  // Handler metadata wins, then the controller class — the same precedence
  // the guards and the document use.
  return (
    Reflect.getMetadata(API_ROLES_METADATA, handlerOf(controller, name)) ??
    Reflect.getMetadata(API_ROLES_METADATA, controller.constructor)
  );
}

describe('T2.16 controller declarations', () => {
  it('pins both handlers to any role, 200 on register and 204 on unregister', () => {
    const controller = new DevicesController(undefined as never);
    expect(rolesOf(controller, 'register')).toEqual(['any']);
    expect(rolesOf(controller, 'unregister')).toEqual(['any']);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handlerOf(controller, 'register'))).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handlerOf(controller, 'unregister'))).toBe(204);
  });

  it('guards both unsafe handlers with CsrfGuard', () => {
    const controller = new DevicesController(undefined as never);
    for (const name of ['register', 'unregister']) {
      expect(Reflect.getMetadata(GUARDS_METADATA, handlerOf(controller, name)), name).toEqual([
        CsrfGuard,
      ]);
    }
  });

  it('shares one per-user rate limit across both handlers', () => {
    const controller = new DevicesController(undefined as never);
    for (const name of ['register', 'unregister']) {
      expect(Reflect.getMetadata(RATE_LIMIT_METADATA, handlerOf(controller, name)), name).toEqual(
        RATE_LIMITS.devices,
      );
    }
    expect(RATE_LIMITS.devices.key).toBe('user');
  });
});
