import 'reflect-metadata';
import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { API_ROLES_METADATA } from '../../common/decorators/api-roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { AddressesController } from '../addresses/addresses.controller.js';
import { AdminRiderDeletionController } from '../admin/admin-rider-deletion.controller.js';
import { AdminUsersController } from '../admin/admin-users.controller.js';
import { UsersController } from './users.controller.js';

/**
 * The T2.15 route declarations. The drift test proves the document matches
 * the declarations; this file pins that the declarations are the intended
 * audiences — a `DELETE /me` accidentally declared `any` would pass drift
 * with a matching document and let an owner or admin delete their account
 * outside the admin anonymisation path, and a rider delete their own
 * account instead of requesting admin approval (0035).
 */

type Handler = (...args: never[]) => unknown;

function rolesOf(controller: object, name: string): unknown {
  const handler = (controller as Record<string, Handler>)[name] as Handler;
  // Handler metadata wins, then the controller class — the same precedence
  // the guards and the document use.
  return (
    Reflect.getMetadata(API_ROLES_METADATA, handler) ??
    Reflect.getMetadata(API_ROLES_METADATA, controller.constructor)
  );
}

function guardsOf(controller: object, name: string): unknown[] {
  const handler = (controller as Record<string, Handler>)[name] as Handler;
  return (Reflect.getMetadata(GUARDS_METADATA, handler) ?? []) as unknown[];
}

function httpCodeOf(controller: object, name: string): unknown {
  const handler = (controller as Record<string, Handler>)[name] as Handler;
  return Reflect.getMetadata(HTTP_CODE_METADATA, handler);
}

describe('T2.15 controller declarations', () => {
  it('pins /me audiences: any for profile, customer-only deletion, rider-only requests', () => {
    const controller = new UsersController(undefined as never);
    expect(rolesOf(controller, 'getProfile')).toEqual(['any']);
    expect(rolesOf(controller, 'updateProfile')).toEqual(['any']);
    expect(rolesOf(controller, 'deleteAccount')).toEqual(['customer']);
    expect(httpCodeOf(controller, 'deleteAccount')).toBe(204);
    for (const name of ['createDeletionRequest', 'getDeletionRequest', 'cancelDeletionRequest']) {
      expect(rolesOf(controller, name), name).toEqual(['rider']);
    }
    expect(httpCodeOf(controller, 'createDeletionRequest')).toBe(201);
    expect(httpCodeOf(controller, 'cancelDeletionRequest')).toBe(204);
  });

  it('pins the address book to customers, 201 on create, 204 on delete', () => {
    const controller = new AddressesController(undefined as never);
    for (const name of ['create', 'list', 'get', 'update', 'remove']) {
      expect(rolesOf(controller, name), name).toEqual(['customer']);
    }
    expect(httpCodeOf(controller, 'create')).toBe(201);
    expect(httpCodeOf(controller, 'remove')).toBe(204);
  });

  it('pins admin status and two-stage rider deletion to admins', () => {
    const controller = new AdminUsersController(undefined as never);
    expect(rolesOf(controller, 'updateStatus')).toEqual(['admin']);
    for (const name of ['temporaryDelete', 'restoreTemporaryDelete', 'permanentDelete']) {
      expect(rolesOf(controller, name), name).toEqual(['admin']);
      expect(httpCodeOf(controller, name), name).toBe(200);
    }
    const deletion = new AdminRiderDeletionController(undefined as never);
    for (const name of [
      'listDeletionRequests',
      'approveDeletionRequest',
      'rejectDeletionRequest',
      'listTemporaryDeleted',
    ]) {
      expect(rolesOf(deletion, name), name).toEqual(['admin']);
    }
    expect(httpCodeOf(deletion, 'approveDeletionRequest')).toBe(200);
    expect(httpCodeOf(deletion, 'rejectDeletionRequest')).toBe(200);
  });

  it('guards every unsafe handler with CsrfGuard and no safe one', () => {
    const users = new UsersController(undefined as never);
    const addresses = new AddressesController(undefined as never);
    const admin = new AdminUsersController(undefined as never);
    const deletion = new AdminRiderDeletionController(undefined as never);
    for (const [controller, name] of [
      [users, 'updateProfile'],
      [users, 'deleteAccount'],
      [users, 'createDeletionRequest'],
      [users, 'cancelDeletionRequest'],
      [addresses, 'create'],
      [addresses, 'update'],
      [addresses, 'remove'],
      [admin, 'updateStatus'],
      [admin, 'temporaryDelete'],
      [admin, 'restoreTemporaryDelete'],
      [admin, 'permanentDelete'],
      [deletion, 'approveDeletionRequest'],
      [deletion, 'rejectDeletionRequest'],
    ] as const) {
      expect(guardsOf(controller, name), name).toEqual([CsrfGuard]);
    }
    for (const [controller, name] of [
      [users, 'getProfile'],
      [users, 'getDeletionRequest'],
      [addresses, 'list'],
      [addresses, 'get'],
      [deletion, 'listDeletionRequests'],
      [deletion, 'listTemporaryDeleted'],
    ] as const) {
      expect(guardsOf(controller, name), name).toEqual([]);
    }
  });
});
