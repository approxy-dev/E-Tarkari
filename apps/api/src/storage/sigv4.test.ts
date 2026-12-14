import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildCanonicalRequest,
  EMPTY_PAYLOAD_SHA256,
  formatAmzDate,
  presignUrl,
  signRequestHeaders,
  uriEncode,
} from './sigv4.js';

/**
 * SigV4 pinned to the worked examples in the AWS documentation
 * (Amazon S3 Developer Guide, "Signature Calculations for the
 * Authorization Header" and "Authenticating Requests: Using Query
 * Parameters"). The keys below are AWS's published example keys —
 * public documentation values, not credentials. If either signature
 * drifts, every provider answers 403 SignatureDoesNotMatch, so these
 * vectors are the contract.
 */
const AWS_EXAMPLE_CREDENTIALS = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
};
const AWS_EXAMPLE_NOW = new Date('2013-05-24T00:00:00.000Z');

describe('sigv4 (AWS documentation vectors)', () => {
  it('reproduces the presigned-URL example signature', () => {
    const url = presignUrl({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      credentials: AWS_EXAMPLE_CREDENTIALS,
      expiresInSeconds: 86400,
      now: AWS_EXAMPLE_NOW,
    });
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt' +
        '?X-Amz-Algorithm=AWS4-HMAC-SHA256' +
        '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
        '&X-Amz-Date=20130524T000000Z' +
        '&X-Amz-Expires=86400' +
        '&X-Amz-SignedHeaders=host' +
        '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it('reproduces the Authorization-header example (ranged GET)', () => {
    const headers = signRequestHeaders({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      credentials: AWS_EXAMPLE_CREDENTIALS,
      headers: { range: 'bytes=0-9' },
      payloadHash: EMPTY_PAYLOAD_SHA256,
      now: AWS_EXAMPLE_NOW,
    });
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 ' +
        'Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
    expect(headers['x-amz-date']).toBe('20130524T000000Z');
    // host is signed but not returned: the HTTP client sets it.
    expect(headers.host).toBeUndefined();
  });

  it('builds the documented canonical request byte for byte', () => {
    const { canonicalRequest, signedHeaders } = buildCanonicalRequest({
      method: 'GET',
      path: '/test.txt',
      query: {},
      headers: {
        host: 'examplebucket.s3.amazonaws.com',
        range: 'bytes=0-9',
        'x-amz-content-sha256': EMPTY_PAYLOAD_SHA256,
        'x-amz-date': '20130524T000000Z',
      },
      payloadHash: EMPTY_PAYLOAD_SHA256,
    });
    expect(signedHeaders).toBe('host;range;x-amz-content-sha256;x-amz-date');
    expect(createHash('sha256').update(canonicalRequest).digest('hex')).toBe(
      '7344ae5b7ee6c3e7e6b0fe0640412a37625d1fbfff95c48bbb2dc43964946972',
    );
  });

  it('binds extra signed headers into a presigned PUT', () => {
    const base = {
      method: 'PUT' as const,
      url: new URL('https://storage.example.invalid/bucket/product_image/x.jpg'),
      credentials: AWS_EXAMPLE_CREDENTIALS,
      expiresInSeconds: 3600,
      now: AWS_EXAMPLE_NOW,
    };
    const bound = presignUrl({
      ...base,
      signedHeaders: { 'content-type': 'image/jpeg', 'content-length': '1234' },
    });
    expect(bound).toContain('X-Amz-SignedHeaders=content-length%3Bcontent-type%3Bhost');
    // A different declared size is a different signature: the grant
    // cannot be replayed for another file shape.
    const other = presignUrl({
      ...base,
      signedHeaders: { 'content-type': 'image/jpeg', 'content-length': '9999' },
    });
    expect(other).not.toBe(bound);
  });

  it('encodes per RFC 3986, not encodeURIComponent', () => {
    expect(uriEncode("a!'()* b/c")).toBe('a%21%27%28%29%2A%20b%2Fc');
    expect(uriEncode('a/b', false)).toBe('a/b');
    expect(uriEncode('~-._012AZaz')).toBe('~-._012AZaz');
  });

  it('formats timestamps in the SigV4 shape', () => {
    expect(formatAmzDate(new Date('2026-12-14T15:51:09.123Z'))).toBe('20261214T155109Z');
  });
});
