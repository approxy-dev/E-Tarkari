import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Locale } from '../lib/i18n';
import { AuthPage } from './auth-page';
import { Providers } from './providers';

/**
 * Login and register are separate pages with a fixed purpose each —
 * never mode/channel toggles on one page. Login renders the split card
 * with an email field only; register adds a mandatory mobile number
 * (stored unverified, no code sent to it). Each has a send-code button
 * and below it a link to the other page (carrying the sanitised `next`).
 * The code always goes to the email address.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined, replace: () => undefined }),
  usePathname: () => '/en/login',
}));

function render(locale: Locale, node: ReactNode): string {
  return renderToString(createElement(Providers, { locale, children: node }));
}

const read = (file: string) => readFileSync(path.resolve(__dirname, file), 'utf8');

describe('login page (mode fixed to login)', () => {
  const html = render(
    'en',
    createElement(AuthPage, { locale: 'en', mode: 'login', next: '/en/checkout' }),
  );

  it('shows the login title, an email field only and Send code', () => {
    expect(html).toContain('Log in');
    expect(html).toContain('Email');
    expect(html).toContain('you@example.com');
    expect(html).toContain('Send code');
    expect(html.match(/<input/g)).toHaveLength(1);
    expect(html).toContain('name="email"');
    expect(html).toContain('type="email"');
    expect(html).not.toContain('name="phone"');
    expect(html).not.toContain('Email or phone');
  });

  it('links below to the register page, carrying next', () => {
    expect(html).toContain('Register new account');
    expect(html).toContain('href="/en/register?next=%2Fen%2Fcheckout"');
  });

  it('has no mode or email/mobile toggle', () => {
    expect(html).not.toContain('I have an account');
    expect(html).not.toContain('I am new here');
    expect(html).not.toContain('aria-pressed');
  });
});

describe('register page (mode fixed to signup)', () => {
  const html = render(
    'ne',
    createElement(AuthPage, { locale: 'ne', mode: 'signup', next: '/ne/checkout' }),
  );

  it('shows register title, email + mandatory mobile and Send code in Nepali', () => {
    expect(html).toContain('नयाँ खाता बनाउनुहोस्');
    expect(html).toContain('इमेल');
    expect(html).toContain('फोन नम्बर');
    // Clean fields only: no mobile-verification notice under the field.
    expect(html).not.toContain('auth-phone-note');
    expect(html).not.toContain('mobileNoVerification');
    expect(html).toContain('कोड पठाउनुहोस्');
    expect(html.match(/<input/g)).toHaveLength(2);
    expect(html).toContain('name="email"');
    expect(html).toContain('name="phone"');
    expect(html).toContain('type="tel"');
    expect(html).not.toContain('इमेल वा फोन');
  });

  it('links below to the login page, carrying next', () => {
    expect(html).toContain('लगइन');
    expect(html).toContain('href="/ne/login?next=%2Fne%2Fcheckout"');
    expect(html).not.toContain('aria-pressed');
  });
});

describe('auth form wiring (source pins)', () => {
  const form = read('auth-form.tsx');
  const loginPage = read('../app/[locale]/login/page.tsx');
  const registerPage = read('../app/[locale]/register/page.tsx');

  it('each route fixes its mode; neither page embeds the other', () => {
    expect(loginPage).toContain('mode="login"');
    expect(loginPage).toContain("route: '/login'");
    expect(registerPage).toContain('mode="signup"');
    expect(registerPage).toContain("route: '/register'");
    expect(loginPage).toContain('sanitizeNext');
    expect(registerPage).toContain('sanitizeNext');
  });

  it('sends the final email-channel contract — no identifier, no toggles', () => {
    expect(form).toContain(
      "body: { email: normalizedEmail, channel: 'email', purpose: mode, language: locale }",
    );
    expect(form).toContain('email: sentEmail,');
    expect(form).toContain('phone: sentPhone,');
    expect(form).toContain("channel: 'email' as const");
    expect(form).toContain("purpose: 'signup' as const");
    expect(form).toContain('preferredLanguage: locale');
    expect(form).toContain("purpose: 'login' as const");
    // No single-identifier contract, no client-chosen channel toggle,
    // no WhatsApp/phone-code path, no split verify-by toggles.
    expect(form).not.toContain('identifier:');
    expect(form).not.toContain('normalizeIdentifierInput');
    expect(form).not.toContain('whatsapp');
    expect(form).not.toContain('fullName');
    expect(form).not.toContain('verifyByEmail');
    expect(form).not.toContain('verifyByMobile');
    expect(form).not.toContain('modeLogin');
    expect(form).not.toContain('modeSignup');
    expect(form).not.toContain('emailOrPhone');
  });

  it('validates email (and register mobile) before any API call', () => {
    expect(form.indexOf('normalizeEmailInput(email)')).toBeLessThan(
      form.indexOf('operations.requestOtp'),
    );
    expect(form.indexOf('normalizePhoneInput(phone)')).toBeLessThan(
      form.indexOf('operations.requestOtp'),
    );
    expect(form).toContain("errors.email = t('validation.invalidEmail')");
    expect(form).toContain("errors.phone = t('validation.invalidPhone')");
    // Mobile is register-only and stored unverified: it is sent only in
    // the signup verify body, never in the code request.
    expect(form).toContain("mode === 'signup' ? normalizePhoneInput(phone) : null");
  });

  it('shows code-sent-to-email and no verification-status notices', () => {
    expect(form).not.toContain('mobileNoVerification');
    expect(form).not.toContain('mobileVerificationUnavailable');
    expect(form).toContain("t('web.auth.codeSentToEmail', { email: sentEmail })");
    expect(form).toContain("t('auth.email')");
    expect(form).toContain("t('auth.emailPlaceholder')");
    expect(form).toContain("t('auth.phone')");
    expect(form).toContain("t('auth.createAccount')");
    expect(form).toContain("t('auth.login')");
  });
});
