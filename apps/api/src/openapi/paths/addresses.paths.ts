import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '../registry.js';
import { servedPath } from '../../http/routing.js';
import {
  AddressListResponseSchema,
  AddressResponseSchema,
  CreateAddressBodySchema,
  UpdateAddressBodySchema,
} from '../schemas/addresses.schema.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the address-book operations (T2.15). The `x-roles` values
 * duplicate `AddressesController`'s class-level `@Roles('customer')`;
 * `compareRoutes` checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const addressIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The address id.' }),
});

const NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such address — including one belonging to another customer.',
);

export function registerAddressesPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('me/addresses', ''),
    operationId: 'createAddress',
    summary: 'Save a delivery address',
    description:
      'Coordinates must fall inside Nepal. At most 10 active addresses; ' +
      'the eleventh is 409 `ADDRESS_LIMIT_REACHED`. The first address ' +
      'becomes the default automatically.',
    tags: ['addresses'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: CreateAddressBodySchema } },
      },
    },
    responses: {
      201: {
        description: 'The saved address.',
        content: { 'application/json': { schema: AddressResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      409: errorResponse('`ADDRESS_LIMIT_REACHED`: 10 active addresses already saved.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/addresses', ''),
    operationId: 'listAddresses',
    summary: 'List saved delivery addresses',
    description: 'Default first, then most recently created. Deleted addresses never appear.',
    tags: ['addresses'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'The caller’s saved addresses.',
        content: { 'application/json': { schema: AddressListResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/addresses', '{id}'),
    operationId: 'getAddress',
    summary: 'Get one saved delivery address',
    description:
      'One of the caller’s own addresses. An id belonging to another ' +
      'customer answers the same 404 as a missing one.',
    tags: ['addresses'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { params: addressIdParam },
    responses: {
      200: {
        description: 'The address.',
        content: { 'application/json': { schema: AddressResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('me/addresses', '{id}'),
    operationId: 'updateAddress',
    summary: 'Update a saved delivery address',
    description:
      'Partial update; `latitude` and `longitude` move together or not at ' +
      'all. `isDefault: true` switches the default atomically; ' +
      '`isDefault: false` on the current default promotes the most recent ' +
      'other address, and is 422 on the only saved address.',
    tags: ['addresses'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: {
      params: addressIdParam,
      body: {
        required: true,
        content: { 'application/json': { schema: UpdateAddressBodySchema } },
      },
    },
    responses: {
      200: {
        description: 'The updated address.',
        content: { 'application/json': { schema: AddressResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: servedPath('me/addresses', '{id}'),
    operationId: 'deleteAddress',
    summary: 'Delete a saved delivery address',
    description:
      'Soft delete. Deleting the default promotes the most recently ' +
      'created remaining address, so exactly one default remains whenever ' +
      'any address does.',
    tags: ['addresses'],
    'x-roles': ['customer'],
    security: [{ bearerAuth: [] }],
    request: { params: addressIdParam },
    responses: {
      204: { description: 'The address is deleted. No body.' },
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
