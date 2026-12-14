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
    expect(LEGAL_DOCUMENTS).toEqual(['terms', 'privacy', 'refund']);
  });

  it('renders nothing when the web origin is not configured', () => {
    expect(legalUrl('terms', 'en', null)).toBeNull();
    expect(normalizeWebUrl(undefined)).toBeNull();
    expect(normalizeWebUrl('')).toBeNull();
    expect(normalizeWebUrl('not a url')).toBeNull();
    expect(normalizeWebUrl('ftp://etarkari.example')).toBeNull();
  });

  it('strips paths and trailing slashes to the origin', () => {
    expect(normalizeWebUrl('https://etarkari.example/ne/')).toBe('https://etarkari.example');
  });
});
