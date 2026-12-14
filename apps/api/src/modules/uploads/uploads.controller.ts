import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { AnyRole } from '../../common/decorators/roles.decorator.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CreateUploadBodySchema,
  type ConfirmUploadResponse,
  type CreateUploadBody,
  type CreateUploadResponse,
  type UploadContentResponse,
  type UploadResponse,
} from '../../openapi/schemas/uploads.schema.js';
import { UploadsService, type UploadDownload } from './uploads.service.js';

/**
 * `/me/uploads` (T3.02): presigned-style upload grants for any
 * signed-in role — owners upload logos, riders KYC documents,
 * customers return photos, admins banners. The route is `@AnyRole`
 * because every role has some purpose; which purpose a caller may
 * mint is gated per-purpose in the service (403), and ownership of
 * an existing grant is the gate for the rest (404 for another
 * user's id).
 *
 * Mutating handlers carry `CsrfGuard` for cookie-authenticated
 * callers (console uploads); bearer callers are exempt inside the
 * guard. The content PUT is a raw body: no JSON parser touches
 * image/pdf content types (main.ts registers only json/urlencoded at
 * 100 KB), so the request stream reaches the service untouched and is
 * streamed to storage under the grant's declared-size cap — the
 * 100 KB JSON limit is neither raised nor bypassed for JSON.
 */
@Controller('me/uploads')
@AnyRole()
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.uploads)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateUploadBodySchema)) body: CreateUploadBody,
    @Req() request: Request,
  ): Promise<CreateUploadResponse> {
    return this.uploads.create(caller, body, { ip: clientIp(request) });
  }

  /**
   * The local adapter's upload target. With S3 this route still exists
   * (the contract is one surface) but the adapter refuses: bytes go
   * straight to the bucket under the presigned URL.
   */
  @Put(':id/content')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.uploads)
  receiveContent(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<UploadContentResponse> {
    return this.uploads.receiveContent(caller, id, request, {
      contentType: request.headers['content-type'],
      contentLength: request.headers['content-length'],
    });
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.uploads)
  confirm(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<ConfirmUploadResponse> {
    return this.uploads.confirm(caller, id, { ip: clientIp(request) });
  }

  @Get(':id')
  @RateLimit(RATE_LIMITS.uploadReads)
  get(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<UploadResponse> {
    return this.uploads.get(caller, id);
  }

  /**
   * Owner (or admin) download of the confirmed bytes. `no-store`:
   * a private document must not sit in a shared cache, and the same
   * header on public purposes costs nothing here — the cacheable
   * path for those is the public route below.
   */
  @Get(':id/download')
  @RateLimit(RATE_LIMITS.uploadReads)
  async download(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.uploads.download(caller, id, { ip: clientIp(request) });
    return toStreamableFile(file, response, 'private, no-store');
  }
}

/**
 * `GET /uploads/signed/:purpose/:fileName` (T6.02) lives on the
 * public controller below beside the public file route: the
 * signed URL is the credential, so there is no session to check.
 * It is in the role-matrix allowlist on purpose, with the
 * signature/expiry judgement in the service — expired, tampered
 * and absent are the one 404, and a successful private fetch is
 * audited under the admin the URL was minted for.
 */

/**
 * `GET /uploads/:purpose/:fileName`: confirmed public-purpose files,
 * no authentication. This is the one new public route of T3.02 and it
 * is in the role-matrix allowlist on purpose: catalog imagery must
 * load for anonymous shoppers. Private purposes answer the same 404
 * as absent keys, so the route is not an oracle for them.
 *
 * No route rate limit: keys are unguessable UUIDs, responses carry
 * immutable cache headers (the key names one immutable object), and
 * the global 120/min IP limit bounds abuse (roadmap §3 rule 9).
 */
@Controller('uploads')
@Public()
export class PublicUploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Get('signed/:purpose/:fileName')
  @RateLimit(RATE_LIMITS.signedDownloadReads)
  async signedFile(
    @Param('purpose') purpose: string,
    @Param('fileName') fileName: string,
    @Query('expires') expires: string | undefined,
    @Query('actor') actor: string | undefined,
    @Query('signature') signature: string | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.uploads.signedFile(
      purpose,
      fileName,
      { expires, actor, signature },
      { ip: clientIp(request) },
    );
    return toStreamableFile(file, response, 'private, no-store');
  }

  @Get(':purpose/:fileName')
  async publicFile(
    @Param('purpose') purpose: string,
    @Param('fileName') fileName: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.uploads.publicFile(purpose, fileName);
    return toStreamableFile(file, response, 'public, max-age=31536000, immutable');
  }
}

/**
 * Serving headers, decided once for both routes:
 *   - the stored content type (magic-byte verified at confirm), never
 *     a client-supplied one, with `nosniff` so browsers do not
 *     second-guess it into HTML;
 *   - inline disposition with the server-generated filename (no user
 *     filename exists to reflect into a header);
 *   - cache policy per route, passed in by the caller.
 */
function toStreamableFile(
  file: UploadDownload,
  response: Response,
  cacheControl: string,
): StreamableFile {
  response.setHeader('Cache-Control', cacheControl);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  return new StreamableFile(file.stream, {
    type: file.contentType,
    disposition: `inline; filename="${file.fileName}"`,
    length: file.sizeBytes,
  });
}
