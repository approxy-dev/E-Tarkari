import { registry, z } from '../registry.js';
import {
  MAX_UPLOAD_SIZE_BYTES,
  UPLOAD_CONTENT_TYPES,
  UPLOAD_PURPOSES,
} from '../../storage/upload-policy.js';

/**
 * Upload schemas (T3.02).
 *
 * Both the runtime validation and the published document (ADR 0005).
 * The purpose/content-type enums come from the one policy file, so the
 * document cannot advertise a purpose the service would refuse. The
 * per-purpose caps are cross-field (purpose x type x size) and are
 * enforced by `assertDeclaredUpload` in the service; the schema
 * carries the global ceiling so an absurd size fails shape validation
 * before any policy runs.
 */

export const UploadPurposeSchema = z.enum(UPLOAD_PURPOSES).openapi({
  description:
    'What the file is for. store_logo, store_banner, product_image, ' +
    'category_image and banner_image are public imagery; rider_document ' +
    'and return_photo are private and never receive a public URL.',
  example: 'product_image',
});

export const UploadContentTypeSchema = z.enum(UPLOAD_CONTENT_TYPES).openapi({
  description:
    'The declared content type. Images accept image/jpeg, image/png and ' +
    'image/webp; rider_document also accepts application/pdf. The bytes ' +
    'are magic-byte checked against this declaration at confirm.',
  example: 'image/jpeg',
});

export const UploadStatusSchema = z.enum(['pending', 'confirmed', 'expired']).openapi({
  description:
    'pending: grant issued, bytes not yet confirmed. confirmed: bytes ' +
    'verified, fileKey may be attached. expired: the one-hour upload ' +
    'window closed before confirm; create a new upload.',
  example: 'pending',
});

export const CreateUploadBodySchema = registry.register(
  'CreateUploadBody',
  z
    .object({
      purpose: UploadPurposeSchema,
      contentType: UploadContentTypeSchema,
      sizeBytes: z
        .number()
        .int()
        .positive()
        .max(MAX_UPLOAD_SIZE_BYTES)
        .openapi({
          description:
            'Exact size of the file in bytes. Per-purpose caps: 5 MiB for ' +
            'images and return photos, 10 MiB for rider documents. The ' +
            'uploaded bytes must match this size exactly.',
          example: 204800,
        }),
    })
    .strict()
    .openapi({
      description:
        'Request an upload grant. No filename is accepted: the storage ' +
        'key is server-generated from the purpose and content type.',
      additionalProperties: false,
    }),
);
export type CreateUploadBody = z.infer<typeof CreateUploadBodySchema>;

export const CreateUploadResponseSchema = registry.register(
  'CreateUploadResponse',
  z
    .object({
      uploadId: z.string().uuid(),
      fileKey: z.string().openapi({
        description:
          'The storage key other modules store when attaching this file ' +
          '(after confirm). Shape: <purpose>/<uuid>.<ext>.',
        example: 'product_image/0f8fad5b-d9cb-469f-a165-70867728950e.jpg',
      }),
      uploadUrl: z.string().openapi({
        description:
          'Where to PUT the raw bytes. API-relative with the local ' +
          'adapter; an absolute presigned URL with S3.',
        example: '/api/v1/me/uploads/0f8fad5b-d9cb-469f-a165-70867728950e/content',
      }),
      method: z.literal('PUT'),
      headers: z.record(z.string(), z.string()).openapi({
        description: 'Headers to send verbatim with the PUT (at least Content-Type).',
        example: { 'Content-Type': 'image/jpeg' },
      }),
      purpose: UploadPurposeSchema,
      contentType: UploadContentTypeSchema,
      sizeBytes: z.number().int().positive(),
      status: UploadStatusSchema,
      expiresAt: z.string().datetime().openapi({
        description: 'The upload window closes at this instant (one hour after creation).',
      }),
    })
    .openapi({
      description:
        'An upload grant: PUT the bytes to uploadUrl with the given ' +
        'headers before expiresAt, then POST the confirm endpoint.',
      additionalProperties: false,
    }),
);
export type CreateUploadResponse = z.infer<typeof CreateUploadResponseSchema>;

export const UploadResponseSchema = registry.register(
  'UploadResponse',
  z
    .object({
      uploadId: z.string().uuid(),
      fileKey: z.string(),
      purpose: UploadPurposeSchema,
      contentType: UploadContentTypeSchema,
      sizeBytes: z.number().int().positive(),
      status: UploadStatusSchema,
      publicUrl: z
        .string()
        .nullable()
        .openapi({
          description:
            'Public URL of the confirmed file, for public purposes only. ' +
            'Always null for rider_document and return_photo, and null ' +
            'while pending.',
          example: '/api/v1/uploads/product_image/0f8fad5b-d9cb-469f-a165-70867728950e.jpg',
        }),
      expiresAt: z.string().datetime(),
      confirmedAt: z.string().datetime().nullable(),
      createdAt: z.string().datetime(),
    })
    .openapi({
      description: 'One upload grant and its state. Only its owner (or an admin download) sees it.',
      additionalProperties: false,
    }),
);
export type UploadResponse = z.infer<typeof UploadResponseSchema>;

export const ConfirmUploadResponseSchema = registry.register(
  'ConfirmUploadResponse',
  z
    .object({
      uploadId: z.string().uuid(),
      fileKey: z.string().openapi({
        description: 'Store this key on the owning record to attach the file.',
      }),
      status: z.literal('confirmed'),
      publicUrl: z.string().nullable(),
      confirmedAt: z.string().datetime(),
    })
    .openapi({
      description:
        'The bytes were verified (existence, exact size, magic bytes) ' +
        'and the upload is confirmed. Confirming again returns the same ' +
        'answer.',
      additionalProperties: false,
    }),
);
export type ConfirmUploadResponse = z.infer<typeof ConfirmUploadResponseSchema>;

export const UploadContentResponseSchema = registry.register(
  'UploadContentResponse',
  z
    .object({
      uploadId: z.string().uuid(),
      sizeBytes: z.number().int().positive(),
      status: z.literal('pending').openapi({
        description: 'Bytes received; the upload is still pending until confirm verifies them.',
      }),
    })
    .openapi({
      description: 'The raw bytes were stored. Call confirm next.',
      additionalProperties: false,
    }),
);
export type UploadContentResponse = z.infer<typeof UploadContentResponseSchema>;
