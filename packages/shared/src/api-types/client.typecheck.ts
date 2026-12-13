/**
 * Compile-time assertions for the generated types and the typed client.
 *
 * This file is typechecked (`tsc --noEmit` includes all of `src`) but never
 * imported, so it is not bundled and nothing here runs. It exists because
 * the vitest suite cannot assert types — esbuild strips them — and because
 * test files are excluded from the shared tsconfig. If a regeneration or a
 * client-type change breaks the contract below, typecheck fails here with
 * the assertion named, instead of a client app failing later.
 *
 * The `@ts-expect-error` lines are the negative half: if the line below one
 * ever starts compiling, the directive itself becomes the error.
 */
import type { ErrorCode } from '../constants';
import type { ErrorMessages } from '../i18n';
import {
  createApiClient,
  type ApiSchema,
  type OperationRequestBody,
  type OperationResponse,
} from './client';
import type { OperationId, components, operations, paths } from './generated';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

// Every operationId is a key of `operations`, and the route table and the
// operations interface cannot drift apart (both are generated together).
export type AssertOperationIdsMatch = Expect<Equal<OperationId, keyof operations>>;

// Path keys are the document's paths, methods resolve to their operation.
export type AssertAddressPath = Expect<
  Equal<paths['/api/v1/me/addresses/{id}']['get'], operations['getAddress']>
>;

// Named schemas stay named and keep their authored shape.
export type AssertProfileRole = Expect<
  Equal<
    ApiSchema<'ProfileResponse'>['role'],
    'admin' | 'store_owner' | 'store_staff' | 'customer' | 'rider'
  >
>;
export type AssertNullableEmail = Expect<
  Equal<components['schemas']['ProfileResponse']['email'], string | null>
>;
export type AssertEmptyBody = Expect<Equal<ApiSchema<'ConsoleEmptyBody'>, Record<string, never>>>;

// Request/response derivation from the operation type.
export type AssertOtpBody = Expect<
  Equal<OperationRequestBody<'requestOtp'>, ApiSchema<'OtpRequestBody'>>
>;
export type AssertNoBody = Expect<Equal<OperationRequestBody<'getHealth'>, never>>;
// An optional request body still derives its body type (not `undefined`).
export type AssertOptionalBody = Expect<
  Equal<OperationRequestBody<'logout'>, ApiSchema<'LogoutBody'>>
>;
export type AssertAddressResponse = Expect<
  Equal<OperationResponse<'getAddress'>, ApiSchema<'AddressResponse'>>
>;
export type Assert204IsVoid = Expect<Equal<OperationResponse<'deleteAddress'>, void>>;
// 200 and 503 both carry the readiness report; only the 2xx body resolves.
export type AssertReadinessResponse = Expect<
  Equal<OperationResponse<'getReadiness'>, ApiSchema<'Readiness'>>
>;

// The error dictionaries are complete maps over the code union.
export type AssertErrorMessagesComplete = Expect<Equal<keyof ErrorMessages, ErrorCode>>;

const api = createApiClient({ baseUrl: 'https://api.example.com' });

export async function assertCallShapes(): Promise<void> {
  // Nothing required: the options argument may be omitted entirely.
  const health = await api.operations.getHealth();
  const status: string = health.status;
  void status;

  // Required path parameter, typed response.
  const address = await api.operations.getAddress({ path: { id: 'x' } });
  const addressText: string = address.addressText;
  void addressText;

  // Required body through the generic form; optional body may be omitted.
  await api.request('requestOtp', { body: { phone: '+9779812345678', purpose: 'login' } });
  await api.operations.logout();
  await api.operations.logout({ body: {} });
  const deleted: void = await api.operations.deleteAccount();
  void deleted;

  // @ts-expect-error path parameters are required for getAddress
  await api.operations.getAddress();
  // @ts-expect-error the path parameter is named `id`, not `addressId`
  await api.operations.getAddress({ path: { addressId: 'x' } });
  // @ts-expect-error requestOtp requires a body
  await api.operations.requestOtp();
  // @ts-expect-error purpose is the database spelling, not free text
  await api.operations.requestOtp({ body: { phone: 'x', purpose: 'password_reset' } });
  // @ts-expect-error getHealth takes no body
  await api.operations.getHealth({ body: {} });
  // @ts-expect-error unknown operation ids do not compile
  await api.request('noSuchOperation');
}
