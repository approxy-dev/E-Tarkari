/**
 * Where a controller method actually lives, in one place.
 *
 * Three things need to agree on this: `main.ts` (which sets the prefix), the
 * OpenAPI document (which must advertise real paths), and the test that checks
 * every route is documented. Before this module the prefix was a literal in
 * `main.ts` and nowhere else, so a change to it would have silently produced a
 * document that described paths the API does not serve.
 */

/** Everything except the probes sits under this. */
export const API_GLOBAL_PREFIX = 'api/v1';

/**
 * Routes served at the root.
 *
 * Orchestrators are configured with `/health` and `/ready` by convention; a
 * version prefix on a liveness probe means every deployment config has to track
 * the API version, which is how a probe ends up pointing at a 404.
 *
 * The values are the route paths *without* a controller base, matching what
 * `setGlobalPrefix(..., { exclude })` compares against.
 */
export const GLOBAL_PREFIX_EXEMPT_ROUTES = ['health', 'ready'] as const;

/** Joins path fragments, collapsing repeated and trailing slashes. */
function joinPath(...parts: string[]): string {
  const joined = parts
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
  return joined ? `/${joined}` : '/';
}

/**
 * The path a request is served at, given a controller base and a method path.
 *
 * `@Controller('users')` + `@Get(':id')` becomes `/api/v1/users/:id`, and
 * `@Controller()` + `@Get('health')` becomes `/health`.
 */
export function servedPath(controllerPath: string, handlerPath: string): string {
  const relative = joinPath(controllerPath, handlerPath);
  const bare = relative.replace(/^\//, '');
  if ((GLOBAL_PREFIX_EXEMPT_ROUTES as readonly string[]).includes(bare)) {
    return relative;
  }
  return joinPath(API_GLOBAL_PREFIX, relative);
}
