export * from './enums';
export * from './i18n';
export * from './money';
export * from './quantity';
export * from './constants';
export * as apiTypes from './api-types';
// The typed client is also flat at the root: `createApiClient` is the one
// entry point every client app reaches for, and burying it behind the
// `apiTypes` namespace would make the common import the awkward one. The
// generated type surface (`paths`, `operations`, …) stays namespaced /
// under `@etarkari/shared/api-types`, where its generic names belong.
export * from './api-types/client';
