# Runbook: object storage (S3-compatible)

T11.04. Uploads (catalog imagery, rider KYC documents, return photos)
live in S3-compatible object storage in production/staging; the local
disk adapter is development-only and refused there. The adapter is
hand-rolled SigV4 (`apps/api/src/storage/sigv4.ts`, pinned to the AWS
documentation vectors, proven live against MinIO — phase11-notes §4);
no AWS SDK is involved, so any S3-compatible provider works: AWS S3,
Cloudflare R2, Backblaze B2, MinIO. This runbook is the owner
checklist: create buckets and keys, set policies, fill the env, run
the smoke. **No value in this file is a real credential or account
id** — every `<placeholder>` comes from the provider account.

## 1. Layout: two buckets (recommended) or one

Purposes split by audience (`apps/api/src/storage/upload-policy.ts`):

| Audience | Purposes                                                                        | Bucket             |
| -------- | ------------------------------------------------------------------------------- | ------------------ |
| public   | `store_logo`, `store_banner`, `product_image`, `category_image`, `banner_image` | `S3_PUBLIC_BUCKET` |
| private  | `rider_document`, `return_photo`                                                | `S3_BUCKET`        |

Recommended: **two buckets**. The public bucket gets a public-read
policy (and optionally a CDN in front); the private bucket gets no
public access at all. A policy mistake then cannot expose a KYC
document, because the document is not in the bucket the policy
touches. Keys are `<purpose>/<uuid>.<ext>` in both layouts.

Single-bucket fallback: leave `S3_PUBLIC_BUCKET` unset and grant
public read on the five public prefixes only (§3). The boot refuses
`S3_PUBLIC_BUCKET` equal to `S3_BUCKET` — naming the private bucket
as public is exactly the accident the split exists to prevent.

## 2. Environment

Set in `deploy/.env.api` (see `deploy/.env.api.example`):

| Variable                                    | Value                                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------- |
| `STORAGE_PROVIDER`                          | `s3` (production/staging refuse `local`)                               |
| `S3_ENDPOINT`                               | Provider endpoint, `https://…` (http only for loopback MinIO)          |
| `S3_REGION`                                 | Provider region (`auto` for R2, `us-east-1` for MinIO default)         |
| `S3_BUCKET`                                 | Private bucket name                                                    |
| `S3_PUBLIC_BUCKET`                          | Public bucket name (recommended; §1)                                   |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | Scoped key, §4                                                         |
| `S3_FORCE_PATH_STYLE`                       | `false` for AWS S3 (virtual-host); `true` for MinIO, accepted by R2/B2 |
| `S3_PUBLIC_BASE_URL`                        | CDN or public-bucket base URL, no trailing key (§6); optional          |
| `S3_SIGNED_DOWNLOAD_TTL_SECONDS`            | Private-document URL lifetime, 30–300, default 300 (roadmap §8 cap)    |

Boot log line confirms the layout without secrets:
`STORAGE_PROVIDER=s3: <host> private=<bucket> public=<bucket> style=path`.

Also set `NEXT_PUBLIC_IMAGE_BASE_URL` in `deploy/.env.prod` to the
same CDN origin as `S3_PUBLIC_BASE_URL` (scheme + host) so the web
app's image optimizer allows it; it is a build arg, so changing it
rebuilds web.

## 3. Bucket policies

Private bucket: **no public policy**. Block public access at the
account/bucket level where the provider offers it (S3 Block Public
Access: all four on). Only the scoped API key (§4) touches it.

Public bucket: public read on objects only — no listing:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PublicReadImages",
      "Effect": "Allow",
      "Principal": { "AWS": ["*"] },
      "Action": ["s3:GetObject"],
      "Resource": ["arn:aws:s3:::<public-bucket>/*"]
    }
  ]
}
```

Single-bucket layout instead grants the same action on the five
public prefixes only — never on `rider_document/*` or
`return_photo/*`:

```json
"Resource": [
  "arn:aws:s3:::<bucket>/store_logo/*",
  "arn:aws:s3:::<bucket>/store_banner/*",
  "arn:aws:s3:::<bucket>/product_image/*",
  "arn:aws:s3:::<bucket>/category_image/*",
  "arn:aws:s3:::<bucket>/banner_image/*"
]
```

(R2/B2 express the same intent in their own policy UI: public bucket
= public read; private bucket = private. The JSON above is the S3/
MinIO shape.)

## 4. API key scope

One key for the API/worker, scoped to the two buckets and only the
operations the adapter performs: `s3:PutObject`, `s3:GetObject`,
`s3:DeleteObject`, `s3:PutObjectTagging` (confirm retag, §5).
No `ListBucket`, no bucket-policy or lifecycle writes — provisioning
is a human action with admin credentials, never the runtime key.
Template (S3/MinIO IAM shape):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject", "s3:PutObjectTagging"],
      "Resource": ["arn:aws:s3:::<private-bucket>/*", "arn:aws:s3:::<public-bucket>/*"]
    }
  ]
}
```

Rotation: create the new key, update `deploy/.env.api`, recreate
api+worker, run the smoke (§7), then delete the old key. Presigned
URLs minted under the old key die with it — upload grants live one
hour and signed downloads ≤5 minutes, so rotate during a quiet
window and expect in-flight uploads to retry.

## 5. Lifecycle: unconfirmed uploads expire

Three layers, in order:

1. **Grant expiry** — presigned PUTs expire with the one-hour grant;
   an abandoned grant cannot upload late.
2. **`upload-cleanup` job** (hourly, worker) — deletes expired
   unconfirmed `file_uploads` rows via `delete_expired_file_uploads()`
   and then their objects. This is the primary sweeper.
3. **Bucket lifecycle rule** (backstop for orphans the job cannot
   see: row deleted but object delete failed, crash between PUT and
   confirm bookkeeping) — every object is born tagged
   `etarkari-state=unconfirmed` (bound into the presigned PUT
   signature, so clients cannot omit it) and confirm retags it
   `etarkari-state=confirmed`. The rule expires only the
   unconfirmed tag, so a confirmed KYC document is never
   lifecycle-deleted. Apply to **both** buckets:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<LifecycleConfiguration>
  <Rule>
    <ID>expire-unconfirmed-uploads</ID>
    <Status>Enabled</Status>
    <Filter>
      <Tag><Key>etarkari-state</Key><Value>unconfirmed</Value></Tag>
    </Filter>
    <Expiration><Days>2</Days></Expiration>
  </Rule>
</LifecycleConfiguration>
```

Two days, not one hour: lifecycle evaluation is daily-grained on
most providers, and the margin guarantees a slow-but-legit confirm
(the grant itself dies at one hour) is never raced. Do **not**
substitute a prefix-expiry rule: prefixes contain confirmed objects.

Note: R2 lifecycle rules support prefix filters; tag filters are an
S3/MinIO/B2 feature — on a provider without tag filters, layer 2
(the job) is the sweeper and this rule is skipped, with orphan
bytes bounded by the job's failure rate. Record which shape the
chosen provider got.

## 6. CDN / public path

`S3_PUBLIC_BASE_URL` is what clients receive as `publicUrl` for
confirmed public images. Options, in order of preference:

1. **CDN in front of the public bucket** (CloudFront / Cloudflare):
   origin = public bucket, cache key = path, TTL long (keys are
   immutable UUIDs; the API public route already serves
   `immutable`). Set `S3_PUBLIC_BASE_URL=https://<cdn-host>`.
2. **Public bucket URL directly**:
   `S3_PUBLIC_BASE_URL=https://<public-bucket>.<endpoint-host>`
   (virtual-host) or `https://<endpoint-host>/<public-bucket>`
   (path style).
3. **Unset**: `publicUrl` is null and clients fall back to the API
   public route (`GET /api/v1/uploads/<key>`), which streams from
   the bucket. Correct but puts image traffic through the API.

Private purposes never get a public URL in any configuration; the
adapter refuses to mint one.

## 7. CORS for browser uploads

Web/admin PUT bytes **directly to the bucket** with the presigned
URL, so both buckets need CORS allowing the console/web origins to
PUT with the signed headers. Mobile apps are not subject to CORS.
S3/MinIO bucket CORS shape (MinIO CE takes CORS from
`MINIO_API_CORS_ALLOW_ORIGIN` instead of the bucket API):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<CORSConfiguration>
  <CORSRule>
    <AllowedOrigin>https://<web-domain></AllowedOrigin>
    <AllowedOrigin>https://<admin-domain></AllowedOrigin>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedMethod>GET</AllowedMethod>
    <AllowedHeader>content-type</AllowedHeader>
    <AllowedHeader>x-amz-tagging</AllowedHeader>
    <MaxAgeSeconds>3600</MaxAgeSeconds>
  </CORSRule>
</CORSConfiguration>
```

`x-amz-tagging` must be allowed or every browser upload fails
preflight. Never `AllowedOrigin *` with credentials — presigned
PUTs carry no cookies, but the origin list is the only thing
stopping another site from spending a leaked grant.

## 8. Verify (owner acceptance)

After filling the env and applying §§3–5, against staging buckets:

```bash
pnpm --filter @etarkari/api build
S3_ENDPOINT=… S3_REGION=… S3_BUCKET=… S3_PUBLIC_BUCKET=… \
S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… S3_FORCE_PATH_STYLE=… \
S3_PUBLIC_BASE_URL=… pnpm smoke:storage
```

14 checks: presigned PUT → confirm stat/prefix/retag → public image
loads via the public path; KYC document anonymous GET refused,
presigned GET works and 403s after expiry; wrong content-type PUT
refused; delete/stat-absent cleanup shape. Objects are removed
afterwards; credentials and signed URLs are never printed.

Local MinIO rehearsal (what T11.04 was proven against): run MinIO
on loopback, create `etarkari-private`/`etarkari-public`, apply the
§3 public policy and §5 lifecycle to both, then the smoke with
`S3_ENDPOINT=http://127.0.0.1:9000 S3_FORCE_PATH_STYLE=true`.

## 9. Failure reading

- Boot refuses naming `S3_*` variables: incomplete set, plaintext
  non-loopback endpoint, or public bucket = private bucket.
- Uploads 500 `INTERNAL_ERROR` with `object storage … failed: 403
<Code>` in the log: `SignatureDoesNotMatch` = wrong secret,
  region, or addressing style; `AccessDenied` = key scope (§4);
  `NoSuchBucket` on reads = bucket name. The key/URL/secret are
  never in the log line by design.
- Browser upload fails but mobile works: CORS (§7), usually the
  missing `x-amz-tagging` allowed header.
- Confirmed file 404s days later: check the object still carries
  `etarkari-state=confirmed`; an unconfirmed tag means confirm's
  retag never landed and lifecycle (§5) collected it — the confirm
  would have failed loudly at the time, so look there first.
