'use client';

import { useEffect, useState } from 'react';
import { useI18n } from './i18n-provider';

/**
 * Offline banner (same feel as Expo app): when the browser goes
 * offline, saved pages/cart keep working and this strip says so.
 * Hides itself when the connection returns.
 */
export function OfflineBanner() {
  const { t } = useI18n();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  if (!offline) return null;
  return (
    <div role="status" className="bg-accent-100 px-4 py-2 text-center text-sm font-semibold text-accent-800">
      {t('mobile.savedDataOffline')}
    </div>
  );
}
