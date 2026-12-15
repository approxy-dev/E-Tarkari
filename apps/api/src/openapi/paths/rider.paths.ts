import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  AttachRiderDocumentBodySchema,
  CreateRiderBodySchema,
  RiderAvailabilitySchema,
  RiderLocationBodySchema,
  RiderLocationResponseSchema,
  RiderOnlineBodySchema,
  RiderProfileSchema,
  UpdateRiderBodySchema,
} from '../schemas/rider.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Registers the rider-onboarding operations (T6.01) and the
 * availability + location operations (T6.03). The `x-roles`
 * values duplicate the controller's `@Roles('rider')`;
 * `compareRoutes` checks the two agree at boot.
 */

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

const docTypeParam = z.object({
  docType: z
    .enum(['nid_front', 'nid_back', 'license', 'vehicle_registration', 'vehicle_photo', 'selfie'])
    .openapi({ description: 'Which KYC document this is; one per type.' }),
});

export function registerRiderPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider'),
    operationId: 'onboardRider',
    summary: 'Onboard as a rider (create the KYC profile)',
    description:
      'Rider role only (chosen at OTP signup; onboarding does not grant ' +
      'the role, so other roles are 403). Creates the profile in KYC ' +
      '`pending`, `offline`, commission seeded from ' +
      '`default_rider_commission_pct`. Citizenship and license numbers ' +
      'are stored AES-256-GCM encrypted with HMAC duplicate hashes and ' +
      'are never returned — the answer carries masked last-4 only. A ' +
      'number already registered to another rider is that field’s 409 ' +
      '(`CITIZENSHIP_TAKEN` / `DRIVING_LICENSE_TAKEN` / ' +
      '`VEHICLE_NUMBER_TAKEN`) without revealing the holder; a second ' +
      'onboarding is 409 `RIDER_ALREADY_ONBOARDED` (PATCH instead). ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: CreateRiderBodySchema } } },
    },
    responses: {
      201: ok('The new rider profile, KYC pending, numbers masked.', RiderProfileSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      409: errorResponse(
        '`CITIZENSHIP_TAKEN`, `DRIVING_LICENSE_TAKEN`, ' +
          '`VEHICLE_NUMBER_TAKEN` or `RIDER_ALREADY_ONBOARDED`. Nothing was created.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'get',
    path: servedPath('me', 'rider'),
    operationId: 'getMyRiderProfile',
    summary: 'Read my rider profile',
    description:
      'Rider role only. The profile with KYC status, rejection reason, ' +
      'masked identity numbers and attached documents (status + upload ' +
      'id; documents are private and have no public URL). Before ' +
      'onboarding this is 404.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: ok('The rider profile.', RiderProfileSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: this rider account has not onboarded yet.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: servedPath('me', 'rider'),
    operationId: 'updateMyRiderProfile',
    summary: 'Update my rider profile',
    description:
      'Rider role only; 404 before onboarding. Partial update — ' +
      '`latitude`/`longitude` move together. Identity-number changes ' +
      're-encrypt and re-hash (duplicates are the same field 409s; ' +
      'keeping your own number is fine). Changing identity, vehicle or ' +
      'license fields after KYC approval/rejection/expiry returns KYC ' +
      'to `pending` and forces the rider offline until re-approved; ' +
      'address/home changes do not. Commission and KYC status are not ' +
      'editable here. Cookie-authenticated callers must send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: UpdateRiderBodySchema } } },
    },
    responses: {
      200: ok('The updated rider profile.', RiderProfileSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: this rider account has not onboarded yet.'),
      409: errorResponse(
        '`CITIZENSHIP_TAKEN`, `DRIVING_LICENSE_TAKEN` or ' +
          '`VEHICLE_NUMBER_TAKEN`. Nothing changed.',
      ),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'put',
    path: servedPath('me', 'rider/documents/{docType}'),
    operationId: 'attachRiderDocument',
    summary: 'Attach or replace a KYC document',
    description:
      'Rider role only; 404 before onboarding. The body names a ' +
      'confirmed `rider_document` upload owned by the caller (upload ' +
      'and confirm through `/me/uploads` first); another user’s ' +
      'upload, an unconfirmed one or a different purpose is the same ' +
      '422. One document per docType: attaching again replaces it and ' +
      'resets that document’s review status to `pending` — and, on a ' +
      'non-pending profile, returns KYC to `pending` and forces the ' +
      'rider offline. Re-attaching the upload already attached is a ' +
      'no-op. Documents are private: no public URL exists; bytes ' +
      'download through `/me/uploads/:id/download` (owner/admin, ' +
      'audited). Answers the whole profile. Cookie-authenticated ' +
      'callers must send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: {
      params: docTypeParam,
      body: { content: { 'application/json': { schema: AttachRiderDocumentBodySchema } } },
    },
    responses: {
      200: ok('The rider profile with the document attached.', RiderProfileSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: this rider account has not onboarded yet.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider/online'),
    operationId: 'goRiderOnline',
    summary: 'Go online (available for dispatch)',
    description:
      'Rider role only; 404 before onboarding. Requires approved KYC ' +
      '(403 `KYC_REQUIRED` otherwise, including a licence date that ' +
      'has passed) and a current location: send the ' +
      '`latitude`/`longitude` pair with the call, or ping ' +
      '`POST /me/rider/location` within the last 5 minutes first — ' +
      'without a fresh pin the answer is 422 `LOCATION_REQUIRED`. ' +
      'Mid-delivery (`busy`) is 409 `RIDER_BUSY`; already online is ' +
      'an idempotent success. Cookie-authenticated callers must ' +
      'send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: RiderOnlineBodySchema } } },
    },
    responses: {
      200: ok('Online, with the current pin.', RiderAvailabilitySchema),
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN` for other roles; `KYC_REQUIRED` when KYC is not approved.'),
      404: errorResponse('`NOT_FOUND`: this rider account has not onboarded yet.'),
      409: errorResponse('`RIDER_BUSY`: a delivery is in progress.'),
      422: errorResponse(
        '`LOCATION_REQUIRED` without a fresh pin, or `VALIDATION_ERROR` ' +
          'for coordinates outside Nepal / an unpaired coordinate.',
      ),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider/offline'),
    operationId: 'goRiderOffline',
    summary: 'Go offline (unavailable for dispatch)',
    description:
      'Rider role only; 404 before onboarding. Refused with 409 ' +
      '`RIDER_BUSY` while a delivery is in hand (`busy`, or an ' +
      'assigned/picked-up order) — finish or drop it first. Open ' +
      'dispatch offers are cancelled with the flip. Already ' +
      'offline is an idempotent success. No body. ' +
      'Cookie-authenticated callers must send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: ok('Offline, with the last known pin.', RiderAvailabilitySchema),
      401: UNAUTHORIZED_RESPONSE,
      403: FORBIDDEN_RESPONSE,
      404: errorResponse('`NOT_FOUND`: this rider account has not onboarded yet.'),
      409: errorResponse('`RIDER_BUSY`: a delivery is in progress.'),
      ...COMMON_ERROR_RESPONSES,
    },
  });

  registry.registerPath({
    method: 'post',
    path: servedPath('me', 'rider/location'),
    operationId: 'recordRiderLocation',
    summary: 'Record a location ping',
    description:
      'Rider role only; 404 before onboarding. Requires approved ' +
      'KYC (403 `KYC_REQUIRED`; an expired rider with a delivery ' +
      'still in hand keeps pinging until it ends). Allowed while ' +
      '`offline` (pre-online positioning), `online` and `busy`. ' +
      'Every ping updates the current location; the retained ' +
      'history appends at most once per 30 seconds, judged in the ' +
      'database — the answer says whether it appended and when it ' +
      'may again. Coordinates must be inside Nepal. Pings are ' +
      'never audited or logged. Cookie-authenticated callers must ' +
      'send the CSRF header.',
    tags: ['riders'],
    'x-roles': ['rider'],
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: RiderLocationBodySchema } } },
    },
    responses: {
      200: ok('Recorded, with the history-throttle state.', RiderLocationResponseSchema),
      401: UNAUTHORIZED_RESPONSE,
      403: errorResponse('`FORBIDDEN` for other roles; `KYC_REQUIRED` when KYC is not approved.'),
      404: errorResponse('`NOT_FOUND`: this rider account has not onboarded yet.'),
      422: VALIDATION_ERROR_RESPONSE,
      ...COMMON_ERROR_RESPONSES,
    },
  });
}
