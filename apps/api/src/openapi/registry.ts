import { extendZodWithOpenApi, OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

/**
 * The one place the Zod namespace is extended.
 *
 * `.openapi()` does not exist on a Zod schema until this has run, and calling it
 * first gives `z.string(...).openapi is not a function` at import time. Because
 * the extension mutates the shared `z` object, it must happen exactly once per
 * process: importing this module is what guarantees that, so every schema module
 * imports `z` from here rather than from `zod` directly.
 *
 * See ADR 0005: the document is generated from these schemas, so a request the
 * API validates and a request the document describes are the same object.
 */
extendZodWithOpenApi(z);

/**
 * The single registry every schema and path is registered against.
 *
 * One instance for the process, because `generateDocument` reads the collected
 * definitions: a second registry would silently produce a document containing
 * only half the API.
 */
export const registry = new OpenAPIRegistry();

export { z };
