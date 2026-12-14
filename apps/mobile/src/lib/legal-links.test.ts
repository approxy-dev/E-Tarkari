import { describe, expect, it } from 'vitest';
import { LEGAL_DOCUMENTS, legalUrl, normalizeWebUrl } from './legal-links';

describe('legal links (T11.08)', () => {
  it('builds locale-prefixed URLs from a configured origin', () => {
    expect(legalUrl('terms', 'en', 'https://etarkari.example')).toBe(
      'https://etarkari.example/en/terms',
    );
    expect(legalUrl('privacy', 'ne', 'https://etarkari.example')).toBe(
      'https://etarkari.example/ne/privacy',
    );
    expect(legalUrl('refund', 'ne', 'https://etarkari.example')).toBe(
      'https://etarkari.example/ne/refund',
    );
    expect(LEGAL_DOCUMENTS).toEqual(['terms', 'privacy', 'refund']);
  });

  it('renders nothing when the web origin is not configured', () => {
    expect(legalUrl('terms', 'en', null)).toBeNull();
    expect(normalizeWebUrl(undefined)).toBeNull();
    expect(normalizeWebUrl('')).toBeNull();
    expect(normalizeWebUrl('   ')).toBeNull();
  });

  it('rejects malformed or non-http origins and strips paths', () => {
    expect(normalizeWebUrl('not a url')).toBeNull();
    expect(normalizeWebUrl('ftp://etarkari.example')).toBeNull();
    expect(normalizeWebUrl('https://etarkari.example/some/path/')).toBe('https://etarkari.example');
    expect(normalizeWebUrl('http://localhost:3000/')).toBe('http://localhost:3000');
  });
});
