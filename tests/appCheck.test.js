import test from 'node:test';
import assert from 'node:assert/strict';
import { ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { validateEnv } from '../src/config/env.js';
import { initFirebaseAppCheck } from '../src/firebase/appCheck.js';
import { createPreRegistration } from '../src/services/registrationService.js';

const BASE_ENV = {
  VITE_FIREBASE_API_KEY: 'demo-api-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'cecati122-c7cfb.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'cecati122-c7cfb',
  VITE_FIREBASE_STORAGE_BUCKET: 'cecati122-c7cfb.firebasestorage.app',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '123456789',
  VITE_FIREBASE_APP_ID: '1:123456789:web:abcdef',
};

test('Fase 7: validateEnv en development y ci nunca exige ni expone appCheckSiteKey', () => {
  const devEnv = validateEnv({
    ...BASE_ENV,
    DEV: true,
    VITE_APP_ENV: 'development',
    VITE_USE_EMULATORS: 'true',
    VITE_APP_CHECK_SITE_KEY: 'ignored-in-dev',
  });
  assert.equal(devEnv.useEmulators, true);
  assert.equal(devEnv.appCheckSiteKey, null);

  const ciEnv = validateEnv({
    ...BASE_ENV,
    CI: 'true',
    VITE_APP_ENV: 'ci',
    VITE_USE_EMULATORS: 'true',
    VITE_APP_CHECK_SITE_KEY: 'ignored-in-ci',
  });
  assert.equal(ciEnv.useEmulators, true);
  assert.equal(ciEnv.appCheckSiteKey, null);
});

test('Fase 7: validateEnv en production soporta ausencia de site key con advertencia y clave presente', () => {
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const prodWithoutKey = validateEnv({
      ...BASE_ENV,
      VITE_APP_ENV: 'production',
      VITE_USE_EMULATORS: 'false',
    });
    assert.equal(prodWithoutKey.appCheckSiteKey, null);
    assert.equal(warnings.some((w) => w.includes('VITE_APP_CHECK_SITE_KEY')), true);
  } finally {
    console.warn = origWarn;
  }

  const prodWithKey = validateEnv({
    ...BASE_ENV,
    VITE_APP_ENV: 'production',
    VITE_USE_EMULATORS: 'false',
    VITE_APP_CHECK_SITE_KEY: 'synthetic-enterprise-site-key',
  });
  assert.equal(prodWithKey.appCheckSiteKey, 'synthetic-enterprise-site-key');
});

test('Fase 7: initFirebaseAppCheck usa ReCaptchaEnterpriseProvider por defecto, inicializa una sola vez por app (HMR-safe) y nunca en emuladores', () => {
  let initCalls = 0;
  let capturedOptions = null;
  const mockApp = { name: '[DEFAULT]' };

  const devRes = initFirebaseAppCheck(
    mockApp,
    { appEnv: 'development', useEmulators: true, appCheckSiteKey: 'any' },
    { initializeAppCheckFn: () => { initCalls += 1; return {}; } }
  );
  assert.equal(devRes.initialized, false);
  assert.equal(devRes.reason, 'disabled-in-emulators');
  assert.equal(initCalls, 0);

  const ciRes = initFirebaseAppCheck(
    mockApp,
    { appEnv: 'ci', useEmulators: true, appCheckSiteKey: 'any' },
    { initializeAppCheckFn: () => { initCalls += 1; return {}; } }
  );
  assert.equal(ciRes.initialized, false);
  assert.equal(ciRes.reason, 'disabled-in-emulators');
  assert.equal(initCalls, 0);

  const missingKeyRes = initFirebaseAppCheck(
    mockApp,
    { appEnv: 'production', useEmulators: false, appCheckSiteKey: null },
    { initializeAppCheckFn: () => { initCalls += 1; return {}; } }
  );
  assert.equal(missingKeyRes.initialized, false);
  assert.equal(missingKeyRes.reason, 'missing-site-key');
  assert.equal(initCalls, 0);

  // Verifica que el proveedor por defecto sea ReCaptchaEnterpriseProvider con la siteKey recibida
  const first = initFirebaseAppCheck(
    mockApp,
    { appEnv: 'production', useEmulators: false, appCheckSiteKey: 'synthetic-enterprise-site-key' },
    {
      initializeAppCheckFn: (_app, opts) => {
        initCalls += 1;
        capturedOptions = opts;
        return { token: 'ok' };
      },
    }
  );
  assert.equal(first.initialized, true);
  assert.equal(first.reused, false);
  assert.equal(capturedOptions.isTokenAutoRefreshEnabled, true);
  assert.equal(capturedOptions.provider instanceof ReCaptchaEnterpriseProvider, true);
  assert.equal(capturedOptions.provider._siteKey, 'synthetic-enterprise-site-key');

  // Protección HMR: segunda llamada sobre la misma instancia reutiliza sin reinicializar
  const second = initFirebaseAppCheck(
    mockApp,
    { appEnv: 'production', useEmulators: false, appCheckSiteKey: 'synthetic-enterprise-site-key' },
    {
      initializeAppCheckFn: () => {
        initCalls += 1;
        return { token: 'should-not-happen' };
      },
    }
  );
  assert.equal(second.initialized, true);
  assert.equal(second.reused, true);
  assert.equal(initCalls, 1);

  // Manejo de error controlado si falla la inicialización
  const failingApp = { name: '[FAILING]' };
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const errRes = initFirebaseAppCheck(
      failingApp,
      { appEnv: 'production', useEmulators: false, appCheckSiteKey: 'synthetic-enterprise-site-key' },
      {
        createProviderFn: (key) => ({ kind: 'mock-enterprise', key }),
        initializeAppCheckFn: () => {
          const err = new Error('AppCheck init failed');
          err.code = 'appCheck/init-failed';
          throw err;
        },
      }
    );
    assert.equal(errRes.initialized, false);
    assert.equal(errRes.reason, 'init-error');
    assert.equal(errRes.appCheck, null);
    assert.equal(warnings.some((w) => w.includes('appCheck/init-failed')), true);
  } finally {
    console.warn = origWarn;
  }
});

test('Fase 7: registrationService diferencia errores de App Check de permisos, red y validación sin reintentos', async () => {
  let attempts = 0;

  await assert.rejects(
    createPreRegistration(
      { fullName: 'Juan Pérez', phone: '4421234567', email: '', courseId: 'c1', courseTitle: 'Curso 1' },
      {
        firestoreDb: {},
        collectionFn: () => ({}),
        serverTimestampFn: () => 'ts',
        addDocFn: async () => {
          attempts += 1;
          const err = new Error('AppCheck token failed');
          err.code = 'appCheck/fetch-status-error';
          throw err;
        },
      }
    ),
    (err) => err.category === 'app-check' && /App Check/i.test(err.message)
  );
  assert.equal(attempts, 1);

  await new Promise((r) => setTimeout(r, 3100));

  await assert.rejects(
    createPreRegistration(
      { fullName: 'Juan Pérez', phone: '4421234567', email: '', courseId: 'c1', courseTitle: 'Curso 1' },
      {
        firestoreDb: {},
        collectionFn: () => ({}),
        serverTimestampFn: () => 'ts',
        addDocFn: async () => {
          const err = new Error('Permission denied');
          err.code = 'permission-denied';
          throw err;
        },
      }
    ),
    (err) => err.category !== 'app-check' && /permisos/i.test(err.message)
  );
});
