/**
 * Which product this binary is (redesign Phase E split). The
 * customer app (`np.etarkari.app`) and the E-Rider app
 * (`np.etarkari.rider`) share packages, never routes: signup fixes
 * this role, and a session for any other role lands on the
 * unsupported screen with a pointer to the other app.
 */
export const APP_ROLE = 'rider' as const;
export const APP_NAME_KEY = 'mobile.riderAppName';
export const APP_TAGLINE_KEY = 'mobile.riderTagline';
/** Device-info label for the session row (not UI copy). */
export const APP_DEVICE_NAME = 'E-Rider';
