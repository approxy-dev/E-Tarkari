import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { servedPath } from '../../http/routing.js';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema } from '../schemas/common.schema.js';
import {
  AttachRegistrationDocumentBodySchema,
  AvailablePackagesSchema,
  CodDepositListSchema,
  CodDepositSchema,
  CodLedgerSchema,
  CommissionRuleBodySchema,
  CommissionRuleSchema,
  CommissionRulesSchema,
  CreateCodDepositBodySchema,
  CreateFlashDealBodySchema,
  DecideCodDepositBodySchema,
  FlashDealListSchema,
  FlashDealSchema,
  HomeFeedQuerySchema,
  HomeFeedSchema,
  PackageReservationSchema,
  RevealIdentityBodySchema,
  RevealIdentitySchema,
  RiderAdmin360Schema,
  RiderAdminListQuerySchema,
  RiderAdminListSchema,
  RiderRegistrationSchema,
  SaveRegistrationDraftBodySchema,
  SearchSuggestionsQuerySchema,
  SearchSuggestionsSchema,
} from '../schemas/redesign.schema.js';
import {
  COMMON_ERROR_RESPONSES,
  FORBIDDEN_RESPONSE,
  UNAUTHORIZED_RESPONSE,
  VALIDATION_ERROR_RESPONSE,
} from './health.paths.js';

/**
 * Redesign Phase F operations (0025–0030): rider registration,
 * package reservation, COD ledger, home feed, Rider Admin,
 * commission rules and flash deals. `x-roles` duplicates the
 * controllers; `compareRoutes` checks agreement at boot.
 */

function ok(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

function err(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

const orderIdParam = z.object({
  orderId: z.string().uuid().openapi({ description: 'The order (package) id.' }),
});
const docTypeParam = z.object({
  docType: z.string().openapi({
    description:
      'Document type: nid_front, nid_back, license, selfie, vehicle_photo, vehicle_registration.',
  }),
});
const idParam = z.object({
  id: z.string().uuid().openapi({ description: 'The row id.' }),
});

interface Op {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  controller: string;
  handler: string;
  operationId: string;
  summary: string;
  description: string;
  tags: string[];
  roles: string[];
  params?: z.ZodObject<z.ZodRawShape>;
  query?: z.ZodObject<z.ZodRawShape>;
  body?: z.ZodType;
  status?: 200 | 201;
  response: z.ZodType;
  responseDescription: string;
  extraErrors?: Record<number, ReturnType<typeof err>>;
}

function register(registry: OpenAPIRegistry, op: Op): void {
  registry.registerPath({
    method: op.method,
    path: servedPath(op.controller, op.handler),
    operationId: op.operationId,
    summary: op.summary,
    description: op.description,
    tags: op.tags,
    'x-roles': op.roles,
    ...(op.roles.includes('public') ? {} : { security: [{ bearerAuth: [] }] }),
    request: {
      ...(op.params === undefined ? {} : { params: op.params }),
      ...(op.query === undefined ? {} : { query: op.query }),
      ...(op.body === undefined
        ? {}
        : {
            body: {
              required: true,
              content: { 'application/json': { schema: op.body } },
            },
          }),
    },
    responses: {
      [op.status ?? 200]: ok(op.responseDescription, op.response),
      ...(op.roles.includes('public')
        ? {}
        : { 401: UNAUTHORIZED_RESPONSE, 403: FORBIDDEN_RESPONSE }),
      422: VALIDATION_ERROR_RESPONSE,
      ...(op.extraErrors ?? {}),
      ...COMMON_ERROR_RESPONSES,
    },
  });
}

export function registerRedesignPaths(registry: OpenAPIRegistry): void {
  const rider = ['rider'];
  const admin = ['admin'];
  const pub = ['public'];

  // Rider registration (0025)
  register(registry, {
    method: 'get',
    controller: 'me/rider',
    handler: 'registration',
    operationId: 'getRiderRegistration',
    summary: 'My rider registration',
    description:
      'Draft/submitted/under-review/approved/rejected state with masked identity numbers, documents and review SLA. `status: none` when never started.',
    tags: ['riders'],
    roles: rider,
    response: RiderRegistrationSchema,
    responseDescription: 'The registration state.',
  });
  register(registry, {
    method: 'put',
    controller: 'me/rider',
    handler: 'registration/draft',
    operationId: 'saveRiderRegistrationDraft',
    summary: 'Save registration draft',
    description:
      'Partial save of one registration step. Identity numbers are encrypted + HMAC-hashed on save and only ever returned masked. Editable while draft or rejected.',
    tags: ['riders'],
    roles: rider,
    body: SaveRegistrationDraftBodySchema,
    response: RiderRegistrationSchema,
    responseDescription: 'The saved draft.',
    extraErrors: {
      409: err(
        '`REGISTRATION_STATUS_CONFLICT` while under review; `CITIZENSHIP_TAKEN`/`DRIVING_LICENSE_TAKEN`/`VEHICLE_NUMBER_TAKEN` for a number already registered.',
      ),
    },
  });
  register(registry, {
    method: 'put',
    controller: 'me/rider',
    handler: 'registration/documents/{docType}',
    operationId: 'attachRiderRegistrationDocument',
    summary: 'Attach registration document',
    description:
      'Attach a confirmed `rider_document` upload as a registration document (replace semantics).',
    tags: ['riders'],
    roles: rider,
    params: docTypeParam,
    body: AttachRegistrationDocumentBodySchema,
    response: RiderRegistrationSchema,
    responseDescription: 'The registration with documents.',
  });
  for (const [handler, operationId, summary] of [
    ['registration/submit', 'submitRiderRegistration', 'Submit registration for KYC review'],
    ['registration/resubmit', 'resubmitRiderRegistration', 'Resubmit registration after rejection'],
  ] as const) {
    register(registry, {
      method: 'post',
      controller: 'me/rider',
      handler,
      operationId,
      summary,
      description:
        'Validates completeness (identity, vehicle, consent, required documents), rejects duplicate citizenship/license/vehicle, creates/updates the pending rider profile and starts the review SLA.',
      tags: ['riders'],
      roles: rider,
      response: RiderRegistrationSchema,
      responseDescription: 'The submitted registration.',
      extraErrors: {
        409: err('duplicate-identity codes / `REGISTRATION_STATUS_CONFLICT`.'),
        422: err(
          '`REGISTRATION_INCOMPLETE` with the missing fields/documents, or `VALIDATION_ERROR`.',
        ),
      },
    });
  }

  // Packages (0026)
  register(registry, {
    method: 'get',
    controller: 'me/rider',
    handler: 'packages/available',
    operationId: 'listAvailablePackages',
    summary: 'Available packages near me',
    description:
      'Ready unassigned packages within dispatch radius, each with store pin, coarse drop area, distances, COD amount, earning breakdown and map deep-link. Packages reserved by another rider are hidden.',
    tags: ['riders'],
    roles: rider,
    response: AvailablePackagesSchema,
    responseDescription: 'Available packages.',
    extraErrors: {
      403: err('`COD_OVERDUE` when held COD is past the deposit deadline/cap, or `FORBIDDEN`.'),
    },
  });
  register(registry, {
    method: 'post',
    controller: 'me/rider',
    handler: 'packages/{orderId}/reserve',
    operationId: 'reservePackage',
    summary: 'Reserve a package (15-minute hold)',
    description:
      'Holds the package for this rider only; one live hold per package, capped active packages per rider. Idempotent for the holder.',
    tags: ['riders'],
    roles: rider,
    params: orderIdParam,
    status: 201,
    response: PackageReservationSchema,
    responseDescription: 'The reservation.',
    extraErrors: {
      409: err('`ASSIGNMENT_NOT_AVAILABLE` (held/taken) or `PACKAGE_LIMIT_REACHED`.'),
    },
  });
  register(registry, {
    method: 'post',
    controller: 'me/rider',
    handler: 'packages/{orderId}/confirm',
    operationId: 'confirmPackage',
    summary: 'Confirm-take a reserved package',
    description:
      'Converts a live reservation into the assignment. An expired hold answers `PACKAGE_RESERVATION_EXPIRED` and the package returns to the pool.',
    tags: ['riders'],
    roles: rider,
    params: orderIdParam,
    response: PackageReservationSchema,
    responseDescription: 'The confirmed reservation with assignment id.',
    extraErrors: { 409: err('`PACKAGE_RESERVATION_EXPIRED` or `ASSIGNMENT_NOT_AVAILABLE`.') },
  });
  register(registry, {
    method: 'delete',
    controller: 'me/rider',
    handler: 'packages/{orderId}/reservation',
    operationId: 'releasePackageReservation',
    summary: 'Release my package reservation',
    description: 'Releases the caller’s live hold; the package returns to the pool.',
    tags: ['riders'],
    roles: rider,
    params: orderIdParam,
    response: PackageReservationSchema,
    responseDescription: 'The released reservation.',
  });

  // COD ledger (0027)
  register(registry, {
    method: 'get',
    controller: 'me/rider',
    handler: 'cod-ledger',
    operationId: 'getRiderCodLedger',
    summary: 'My COD ledger',
    description:
      'Collected/deposited/held per Kathmandu day, pending deposits, deadline hour, cap and overdue state.',
    tags: ['riders'],
    roles: rider,
    response: CodLedgerSchema,
    responseDescription: 'The COD ledger.',
  });
  register(registry, {
    method: 'post',
    controller: 'me/rider',
    handler: 'cod-deposits',
    operationId: 'submitCodDeposit',
    summary: 'Submit a COD deposit',
    description:
      'Records a cash/bank/eSewa/Khalti deposit with optional proof upload for admin reconciliation. Money moves only on admin confirmation. Idempotent per rider + idempotencyKey.',
    tags: ['riders'],
    roles: rider,
    body: CreateCodDepositBodySchema,
    status: 201,
    response: CodDepositSchema,
    responseDescription: 'The pending deposit.',
  });

  // Home feed (0029)
  register(registry, {
    method: 'get',
    controller: 'home',
    handler: 'feed',
    operationId: 'getHomeFeed',
    summary: 'Home feed',
    description:
      'Targeted banners, live flash deals, ordered featured categories, just-for-you products and nearby stores for a pin (defaults to Kathmandu centre).',
    tags: ['banners'],
    roles: pub,
    query: HomeFeedQuerySchema,
    response: HomeFeedSchema,
    responseDescription: 'The home feed.',
  });
  register(registry, {
    method: 'get',
    controller: 'home',
    handler: 'search-suggestions',
    operationId: 'getSearchSuggestions',
    summary: 'Search suggestions (synonym-aware)',
    description:
      'Romanised/Nepali synonyms expand the query (golbheda → tomato) before product matching.',
    tags: ['banners'],
    roles: pub,
    query: SearchSuggestionsQuerySchema,
    response: SearchSuggestionsSchema,
    responseDescription: 'Suggestions.',
  });
  register(registry, {
    method: 'get',
    controller: 'admin/flash-deals',
    handler: '',
    operationId: 'listFlashDeals',
    summary: 'List flash deals (admin)',
    description: 'Admin only. All flash deals, newest window first.',
    tags: ['admin'],
    roles: admin,
    response: FlashDealListSchema,
    responseDescription: 'Flash deals.',
  });
  register(registry, {
    method: 'post',
    controller: 'admin/flash-deals',
    handler: '',
    operationId: 'createFlashDeal',
    summary: 'Create a flash deal (admin)',
    description:
      'Admin only. Original price snapshots from the variant; deal price must be below it.',
    tags: ['admin'],
    roles: admin,
    body: CreateFlashDealBodySchema,
    status: 201,
    response: FlashDealSchema,
    responseDescription: 'The created flash deal.',
  });

  // Rider Admin (0030)
  register(registry, {
    method: 'get',
    controller: 'admin/rider-admin',
    handler: 'riders',
    operationId: 'listRiderAdminRiders',
    summary: 'Rider Admin list / KYC queue',
    description:
      'Rider 360 rows (location age, current package, earnings, COD held, masked identity last-3) with summary and zone aggregates. Filter `kycStatus=pending` for the SLA-ordered KYC queue.',
    tags: ['admin'],
    roles: admin,
    query: RiderAdminListQuerySchema,
    response: RiderAdminListSchema,
    responseDescription: 'Riders, summary and zones.',
  });
  register(registry, {
    method: 'get',
    controller: 'admin/rider-admin',
    handler: 'riders/{id}',
    operationId: 'getRiderAdminRider',
    summary: 'Rider Admin 360 detail',
    description: 'One rider 360. Signed document URLs live on `GET /admin/riders/{id}`.',
    tags: ['admin'],
    roles: admin,
    params: idParam,
    response: RiderAdmin360Schema,
    responseDescription: 'The rider 360.',
    extraErrors: { 404: err('`NOT_FOUND`: no such rider.') },
  });
  register(registry, {
    method: 'post',
    controller: 'admin/rider-admin',
    handler: 'riders/{id}/reveal-identity',
    operationId: 'revealRiderIdentity',
    summary: 'Reveal full identity number (audited)',
    description:
      'Admin only. Decrypts one citizenship/license number; every reveal writes an audit row naming admin, rider, field and reason — never the value.',
    tags: ['admin'],
    roles: admin,
    params: idParam,
    body: RevealIdentityBodySchema,
    response: RevealIdentitySchema,
    responseDescription: 'The revealed value, once.',
    extraErrors: { 404: err('`NOT_FOUND`: no such rider.') },
  });
  register(registry, {
    method: 'get',
    controller: 'admin/rider-admin',
    handler: 'cod-deposits',
    operationId: 'listCodDeposits',
    summary: 'COD deposits queue (admin)',
    description:
      'Admin only. Deposits newest first; filter `?status=pending` for the reconciliation queue.',
    tags: ['admin'],
    roles: admin,
    query: z.object({
      status: z
        .enum(['pending', 'confirmed', 'rejected'])
        .optional()
        .describe('Filter by deposit status; pending is the reconciliation queue.'),
    }),
    response: CodDepositListSchema,
    responseDescription: 'COD deposits.',
  });
  register(registry, {
    method: 'post',
    controller: 'admin/rider-admin',
    handler: 'cod-deposits/{id}/confirm',
    operationId: 'confirmCodDeposit',
    summary: 'Confirm a COD deposit',
    description:
      'Admin only. Writes the remittance and confirms the deposit in one transaction; held COD drops by the amount.',
    tags: ['admin'],
    roles: admin,
    params: idParam,
    response: CodDepositSchema,
    responseDescription: 'The confirmed deposit.',
    extraErrors: { 409: err('`COD_DEPOSIT_STATUS_CONFLICT`: already decided.') },
  });
  register(registry, {
    method: 'post',
    controller: 'admin/rider-admin',
    handler: 'cod-deposits/{id}/reject',
    operationId: 'rejectCodDeposit',
    summary: 'Reject a COD deposit',
    description: 'Admin only. Reason required; no money moves.',
    tags: ['admin'],
    roles: admin,
    params: idParam,
    body: DecideCodDepositBodySchema,
    response: CodDepositSchema,
    responseDescription: 'The rejected deposit.',
    extraErrors: { 409: err('`COD_DEPOSIT_STATUS_CONFLICT`: already decided.') },
  });
  register(registry, {
    method: 'get',
    controller: 'admin/rider-admin',
    handler: 'commission-rules',
    operationId: 'listCommissionRules',
    summary: 'Commission rules',
    description: 'Admin only. Default 85% + Rs 15 plus zone/distance/peak tiers.',
    tags: ['admin'],
    roles: admin,
    response: CommissionRulesSchema,
    responseDescription: 'Commission rules.',
  });
  register(registry, {
    method: 'post',
    controller: 'admin/rider-admin',
    handler: 'commission-rules',
    operationId: 'createCommissionRule',
    summary: 'Create a commission rule',
    description:
      'Admin only. Active non-default rules win by priority when zone/distance/peak match; snapshots on delivered orders never change.',
    tags: ['admin'],
    roles: admin,
    body: CommissionRuleBodySchema,
    status: 201,
    response: CommissionRuleSchema,
    responseDescription: 'The created rule.',
  });
  register(registry, {
    method: 'patch',
    controller: 'admin/rider-admin',
    handler: 'commission-rules/{id}',
    operationId: 'updateCommissionRule',
    summary: 'Update a commission rule',
    description: 'Admin only. Applies to future deliveries only; earning snapshots are immutable.',
    tags: ['admin'],
    roles: admin,
    params: idParam,
    body: CommissionRuleBodySchema,
    response: CommissionRuleSchema,
    responseDescription: 'The updated rule.',
    extraErrors: { 404: err('`NOT_FOUND`: no such rule.') },
  });
}
