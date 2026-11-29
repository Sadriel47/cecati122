import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';

const APP_CHECK_INSTANCES_KEY = '__CECATI_APP_CHECK_INSTANCES__';

function getAppCheckRegistry() {
  if (!globalThis[APP_CHECK_INSTANCES_KEY]) {
    globalThis[APP_CHECK_INSTANCES_KEY] = new WeakMap();
  }
  return globalThis[APP_CHECK_INSTANCES_KEY];
}

/**
 * Inicializa Firebase App Check con reCAPTCHA Enterprise de forma única y segura por instancia de Firebase App.
 * Solo se habilita en producción cuando existe VITE_APP_CHECK_SITE_KEY (clave score-based de reCAPTCHA Enterprise).
 * En desarrollo/CI con emuladores nunca carga reCAPTCHA Enterprise ni solicita tokens externos.
 *
 * @param {import('firebase/app').FirebaseApp | null} firebaseApp
 * @param {{ appEnv?: string, useEmulators?: boolean, appCheckSiteKey?: string | null } | null} envConfig
 * @param {{ initializeAppCheckFn?: Function, createProviderFn?: Function }} [deps]
 */
export function initFirebaseAppCheck(firebaseApp, envConfig, deps = {}) {
  if (!firebaseApp || !envConfig) {
    return { initialized: false, reused: false, appCheck: null, reason: 'missing-app-or-env' };
  }

  if (envConfig.useEmulators || envConfig.appEnv !== 'production') {
    return { initialized: false, reused: false, appCheck: null, reason: 'disabled-in-emulators' };
  }

  const siteKey = typeof envConfig.appCheckSiteKey === 'string' ? envConfig.appCheckSiteKey.trim() : '';
  if (!siteKey) {
    return { initialized: false, reused: false, appCheck: null, reason: 'missing-site-key' };
  }

  const registry = getAppCheckRegistry();
  if (registry.has(firebaseApp)) {
    return {
      initialized: true,
      reused: true,
      appCheck: registry.get(firebaseApp),
      reason: 'already-initialized',
    };
  }

  const {
    initializeAppCheckFn = initializeAppCheck,
    createProviderFn = (key) => new ReCaptchaEnterpriseProvider(key),
  } = deps;

  try {
    const appCheck = initializeAppCheckFn(firebaseApp, {
      provider: createProviderFn(siteKey),
      isTokenAutoRefreshEnabled: true,
    });
    registry.set(firebaseApp, appCheck);
    return {
      initialized: true,
      reused: false,
      appCheck,
      reason: 'initialized',
    };
  } catch (err) {
    console.warn('⚠️ No se pudo inicializar Firebase App Check:', err?.code || 'unknown');
    return {
      initialized: false,
      reused: false,
      appCheck: null,
      reason: 'init-error',
    };
  }
}
