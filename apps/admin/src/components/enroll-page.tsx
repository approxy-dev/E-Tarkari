'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { guardRedirect, type ConsoleUser } from '../lib/auth';
import { AuthShell } from './auth-shell';
import { useI18n } from './i18n-provider';
import { MfaEnroll } from './mfa-enroll';
import { useSession } from './session-provider';

/**
 * Authenticated optional enrollment (`/enroll`, T9.01): the dashboard
 * nudge target for owners/staff. Admins never need it (login forces
 * enrollment), but re-enrollment with a session is the same flow.
 * Anonymous visitors are bounced to login with a return path.
 */
export function EnrollPage() {
  const { t } = useI18n();
  const { status, sessionExpired, signIn } = useSession();
  const router = useRouter();

  useEffect(() => {
    const target = guardRedirect(status, '/enroll', sessionExpired);
    if (target !== null) router.replace(target);
  }, [router, sessionExpired, status]);

  const finish = (user: ConsoleUser, expiresIn: number) => {
    signIn(user, expiresIn);
    router.replace('/dashboard');
  };

  return (
    <AuthShell title={t('console.enroll.title')}>
      {status === 'authenticated' ? (
        <MfaEnroll
          required={false}
          onComplete={finish}
          onSkip={() => router.replace('/dashboard')}
        />
      ) : (
        <p
          role="status"
          className="rounded-[14px] bg-brand-cream px-4 py-6 text-center text-sm text-ink-muted"
        >
          {t('console.shell.loadingSession')}
        </p>
      )}
    </AuthShell>
  );
}
