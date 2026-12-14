import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  ConfirmUploadResponseSchema,
  CreateUploadBodySchema,
  CreateUploadResponseSchema,
  UploadContentResponseSchema,
  UploadResponseSchema,
} from '../schemas/uploads.schema.js';
import { z } from '../registry.js';
import {
  COMMON_ERROR_RESPONSES,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the upload operations (T3.02). The `x-roles` values
 * duplicate the controllers' `@AnyRole()` / `@Public()`;
 * `compareRoutes` checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const CSRF_RESPONSE = errorResponse('`CSRF_INVALID`: cookie session without the CSRF header.');
const NOT_FOUND_RESPONSE = errorResponse(
  '`NOT_FOUND`: no such upload for this caller. Another user’s upload id ' +
    'answers identically, so existence is not revealed.',
);

const uploadIdParam = z.object({
  id: z.string().uuid().openapi({ description: 'The upload id from the grant.' }),
});

export function registerUploadsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('me/uploads', ''),
    operationId: 'createUpload',
    summary: 'Request an upload grant',
    description:
      'Validates purpose, content type and exact size against the ' +
      'per-purpose policy (images 5 MiB; rider_document 10 MiB with PDF; ' +
      'return_photo 5 MiB images) and returns a one-hour grant: PUT the ' +
      'raw bytes to uploadUrl with the returned headers, then confirm. ' +
      'No filename is accepted; the fileKey is server-generated. ' +
      'Minting is purpose-gated by role: banner/category images are ' +
      'admin-only; store logo/banner and product images need admin or ' +
      'a user who owns/staffs a store; rider_document is rider-only; ' +
      'return_photo is customer-only (403 `FORBIDDEN` otherwise). ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['uploads'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: CreateUploadBodySchema } },
      },
    },
    responses: {
      201: {
        description: 'The upload grant.',
        content: { 'application/json': { schema: CreateUploadResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse(
        '`FORBIDDEN` (this role may not mint this purpose) or `CSRF_INVALID` ' +
          '(cookie session without the CSRF header).',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'put',
    path: servedPath('me/uploads', '{id}/content'),
    operationId: 'uploadContent',
    summary: 'Upload the raw bytes (local adapter target)',
    description:
      'The uploadUrl the local storage adapter mints. The body is the ' +
      'raw file, streamed to storage under the grant’s declared size: ' +
      'Content-Type must match the grant and the byte count must match ' +
      'sizeBytes exactly. With the S3 adapter bytes go straight to the ' +
      'bucket under a presigned URL and this route refuses. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['uploads'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: {
      params: uploadIdParam,
      body: {
        required: true,
        content: {
          'image/jpeg': { schema: z.string().openapi({ format: 'binary' }) },
          'image/png': { schema: z.string().openapi({ format: 'binary' }) },
          'image/webp': { schema: z.string().openapi({ format: 'binary' }) },
          'application/pdf': { schema: z.string().openapi({ format: 'binary' }) },
        },
      },
    },
    responses: {
      200: {
        description: 'Bytes stored; confirm next.',
        content: { 'application/json': { schema: UploadContentResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: CSRF_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me/uploads', '{id}/confirm'),
    operationId: 'confirmUpload',
    summary: 'Confirm an upload',
    description:
      'Verifies the stored object exists, is exactly the declared size, ' +
      'and its magic bytes match the declared content type, then marks ' +
      'the grant confirmed. The returned fileKey is what other records ' +
      'store to attach the file; public purposes also return a ' +
      'publicUrl, private purposes never do. Idempotent. An expired ' +
      'grant answers 422. Cookie-authenticated callers must send the ' +
      'CSRF header.',
    tags: ['uploads'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: { params: uploadIdParam },
    responses: {
      200: {
        description: 'The confirmed upload.',
        content: { 'application/json': { schema: ConfirmUploadResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      403: CSRF_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/uploads', '{id}'),
    operationId: 'getUpload',
    summary: 'Read one upload grant',
    description:
      'The owner’s view of a grant, including its status and, for a ' +
      'confirmed public-purpose file, its publicUrl.',
    tags: ['uploads'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: { params: uploadIdParam },
    responses: {
      200: {
        description: 'The upload grant.',
        content: { 'application/json': { schema: UploadResponseSchema } },
      },
      401: UNAUTHORIZED_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me/uploads', '{id}/download'),
    operationId: 'downloadUpload',
    summary: 'Download a confirmed upload',
    description:
      'The confirmed bytes for the owner, or for an admin reviewing a ' +
      'private document. Private downloads are audited and served ' +
      'no-store. An unconfirmed grant answers 422.',
    tags: ['uploads'],
    'x-roles': ['any'],
    security: [{ bearerAuth: [] }],
    request: { params: uploadIdParam },
    responses: {
      200: {
        description: 'The file bytes, with the verified content type.',
        content: {
          'image/jpeg': { schema: z.string().openapi({ format: 'binary' }) },
          'image/png': { schema: z.string().openapi({ format: 'binary' }) },
          'image/webp': { schema: z.string().openapi({ format: 'binary' }) },
          'application/pdf': { schema: z.string().openapi({ format: 'binary' }) },
        },
      },
      401: UNAUTHORIZED_RESPONSE,
      404: NOT_FOUND_RESPONSE,
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('uploads', '{purpose}/{fileName}'),
    operationId: 'getPublicUpload',
    summary: 'Fetch a confirmed public file',
    description:
      'Public-purpose imagery (store logos/banners, product/category/' +
      'banner images) for anonymous shoppers, with immutable cache ' +
      'headers. Private purposes, unconfirmed grants and absent keys ' +
      'all answer the same 404.',
    tags: ['uploads'],
    'x-roles': ['public'],
    request: {
      params: z.object({
        purpose: z.string().openapi({
          description: 'The public purpose segment of the fileKey.',
          example: 'product_image',
        }),
        fileName: z.string().openapi({
          description: 'The <uuid>.<ext> segment of the fileKey.',
          example: '0f8fad5b-d9cb-469f-a165-70867728950e.jpg',
        }),
      }),
    },
    responses: {
      200: {
        description: 'The file bytes, with the verified content type.',
        content: {
          'image/jpeg': { schema: z.string().openapi({ format: 'binary' }) },
          'image/png': { schema: z.string().openapi({ format: 'binary' }) },
          'image/webp': { schema: z.string().openapi({ format: 'binary' }) },
        },
      },
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('uploads', 'signed/{purpose}/{fileName}'),
    operationId: 'getSignedUpload',
    summary: 'Fetch a private file with a signed URL',
    description:
      'No session: the signed URL itself is the credential (minted ' +
      'for an admin by the KYC review detail read, expiring within ' +
      'five minutes, bound to the minting admin). Expired, tampered, ' +
      'malformed and absent grants all answer the same 404; public ' +
      'purposes are refused here. A successful fetch is audited ' +
      'under the minting admin and served no-store.',
    tags: ['uploads'],
    'x-roles': ['public'],
    request: {
      params: z.object({
        purpose: z.string().openapi({
          description: 'The private purpose segment of the fileKey.',
          example: 'rider_document',
        }),
        fileName: z.string().openapi({
          description: 'The <uuid>.<ext> segment of the fileKey.',
          example: '0f8fad5b-d9cb-469f-a165-70867728950e.pdf',
        }),
      }),
      query: z.object({
        expires: z.string().openapi({ description: 'Unix expiry seconds, as minted.' }),
        actor: z.string().uuid().openapi({ description: 'The admin the URL was minted for.' }),
        signature: z.string().openapi({ description: 'The HMAC signature, as minted.' }),
      }),
    },
    responses: {
      200: {
        description: 'The file bytes, with the verified content type.',
        content: {
          'image/jpeg': { schema: z.string().openapi({ format: 'binary' }) },
          'image/png': { schema: z.string().openapi({ format: 'binary' }) },
          'image/webp': { schema: z.string().openapi({ format: 'binary' }) },
          'application/pdf': { schema: z.string().openapi({ format: 'binary' }) },
        },
      },
      404: NOT_FOUND_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
