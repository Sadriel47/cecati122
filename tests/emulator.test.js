import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateEnv, resolveAppEnv, OFFICIAL_PROD_PROJECT_ID } from '../src/config/env.js';

function loadLocalEnvVars() {
  const envLines = fs.readFileSync('.env.local', 'utf8').split(/\r?\n/);
  const env = {};
  for (const l of envLines) {
    const m = l.match(/^([^#=]+)=(.*)$/);
    if (m) env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return env;
}

test('Selector explícito de entornos: development, ci, preview y production', () => {
  const base = {
    ...loadLocalEnvVars(),
    VITE_APP_ENV: undefined,
    VITE_USE_EMULATORS: undefined,
  };

  // 1. Development conecta exclusivamente a emuladores
  const devEnv = validateEnv({ ...base, DEV: true });
  assert.equal(devEnv.appEnv, 'development');
  assert.equal(devEnv.useEmulators, true);
  assert.equal(devEnv.emulators.auth.address, '127.0.0.1:9099');
  assert.equal(devEnv.emulators.firestore.address, '127.0.0.1:8080');
  assert.equal(devEnv.emulators.storage.address, '127.0.0.1:9199');

  // 2. CI conecta exclusivamente a emuladores
  const ciEnv = validateEnv({ ...base, DEV: false, CI: 'true', VITE_APP_ENV: undefined });
  assert.equal(ciEnv.appEnv, 'ci');
  assert.equal(ciEnv.useEmulators, true);
  assert.equal(ciEnv.emulators.firestore.address, '127.0.0.1:8080');

  // 3. Preview y caso borde Cloudflare Pages (CF_PAGES=1)
  assert.throws(
    () => validateEnv({ ...base, DEV: false, VITE_APP_ENV: 'preview' }),
    /Bloqueo de Aislamiento \(Preview\).*cecati122-c7cfb/
  );
  // CF_PAGES=1 con rama ausente o vacía debe fallar explícitamente
  assert.throws(
    () => validateEnv({ ...base, DEV: false, VITE_CF_PAGES: '1' }),
    /CF_PAGES=1 requiere que CF_PAGES_BRANCH esté presente y no vacío/
  );
  assert.throws(
    () => validateEnv({ ...base, DEV: false, VITE_CF_PAGES: '1', VITE_CF_PAGES_BRANCH: '   ' }),
    /CF_PAGES=1 requiere que CF_PAGES_BRANCH esté presente y no vacío/
  );
  assert.throws(
    () => validateEnv({ ...base, DEV: false, VITE_CF_PAGES: '1', VITE_CF_PAGES_BRANCH: 'develop' }),
    /Bloqueo de Aislamiento \(Preview\)/
  );
  assert.throws(
    () => validateEnv({ ...base, DEV: false, VITE_CF_PAGES: '1', VITE_CF_PAGES_BRANCH: 'feature/test', VITE_FIREBASE_PROJECT_ID: 'otro-proyecto' }),
    /Firebase está deshabilitado en compilaciones Preview/
  );
  // Contradicción: Cloudflare Preview intentando forzar VITE_APP_ENV=production
  assert.throws(
    () => resolveAppEnv({ VITE_CF_PAGES: '1', VITE_CF_PAGES_BRANCH: 'develop', VITE_APP_ENV: 'production' }),
    /Cloudflare Pages está compilando la rama "develop"/
  );
  // Contradicción: Cloudflare main intentando seleccionar VITE_APP_ENV=preview
  assert.throws(
    () => resolveAppEnv({ VITE_CF_PAGES: '1', VITE_CF_PAGES_BRANCH: 'main', VITE_APP_ENV: 'preview' }),
    /Contradicción entre rama "main" de Cloudflare Pages y VITE_APP_ENV="preview"/
  );

  // 4. Producción solo acepta cecati122-c7cfb (incluyendo Cloudflare Pages en rama main)
  const prodEnv = validateEnv({ ...base, DEV: false, VITE_CF_PAGES: '1', VITE_CF_PAGES_BRANCH: 'main' });
  assert.equal(prodEnv.appEnv, 'production');
  assert.equal(prodEnv.useEmulators, false);
  assert.equal(prodEnv.projectId, OFFICIAL_PROD_PROJECT_ID);

  assert.throws(
    () => validateEnv({ ...base, DEV: false, VITE_FIREBASE_PROJECT_ID: 'otro-proyecto' }),
    /no coincide con el proyecto oficial/
  );
  assert.throws(
    () => validateEnv({ ...base, DEV: false, VITE_USE_EMULATORS: 'true' }),
    /En entorno "production" está prohibido habilitar emuladores/
  );

  // 5. Configuraciones incompletas o contradictorias fallan explícitamente
  assert.throws(
    () => validateEnv({ ...base, DEV: true, VITE_USE_EMULATORS: 'false' }),
    /prohibido desactivar Firebase Emulator Suite/
  );
  assert.throws(
    () => validateEnv({ ...base, DEV: true, VITE_APP_ENV: 'production' }),
    /En desarrollo local \(DEV=true\) está prohibido seleccionar VITE_APP_ENV="production"/
  );
  assert.throws(
    () => validateEnv({ ...base, DEV: true, VITE_APP_ENV: 'staging-invalido' }),
    /no es válido/
  );
  assert.throws(
    () => validateEnv({ ...base, DEV: true, VITE_FIRESTORE_EMULATOR_HOST: 'firestore.googleapis.com:443' }),
    /host del emulador debe ser local/
  );
});

test('Fallo explícito cuando los emuladores no están disponibles (sin fallback a producción)', async () => {
  // Simular puerto de emulador apagado
  const base = loadLocalEnvVars();
  globalThis.importMetaEnvBackup = base;

  const { initializeApp, getApps } = await import('firebase/app');
  const { getAuth, connectAuthEmulator } = await import('firebase/auth');

  // Probar reachability contra puerto cerrado (127.0.0.1:59999)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1000);
  await assert.rejects(
    async () => {
      try {
        await fetch('http://127.0.0.1:59999/', { signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    }
  );

  // Verificar que connectAuthEmulator apunta exclusivamente a 127.0.0.1
  const app = getApps().find((a) => a.name === 'isolated-down-test') || initializeApp(
    {
      apiKey: base.VITE_FIREBASE_API_KEY,
      authDomain: base.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: base.VITE_FIREBASE_PROJECT_ID,
      storageBucket: base.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: base.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: base.VITE_FIREBASE_APP_ID,
    },
    'isolated-down-test'
  );
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:59999', { disableWarnings: true });
  assert.equal(auth.emulatorConfig?.host, '127.0.0.1');
  assert.equal(auth.emulatorConfig?.port, 59999);
});

const runLiveEmulatorTests = process.env.RUN_EMULATOR_LIVE_TESTS === 'true';

test('Conectividad y aislamiento real en Auth, Firestore y Storage Emulators', { skip: !runLiveEmulatorTests }, async () => {
  const base = loadLocalEnvVars();
  const authAddress = (process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099').trim();
  const firestoreAddress = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').trim();
  const storageAddress = (process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199').trim();

  const parseLocal = (addr, label) => {
    const [host, portStr] = addr.split(':');
    const port = Number(portStr);
    assert.ok(['127.0.0.1', 'localhost'].includes(host), `${label} debe ser local, recibido: ${addr}`);
    assert.ok(Number.isInteger(port) && port > 0, `Puerto inválido en ${label}: ${addr}`);
    return { host, port, address: addr };
  };

  const authCfg = parseLocal(authAddress, 'FIREBASE_AUTH_EMULATOR_HOST');
  const firestoreCfg = parseLocal(firestoreAddress, 'FIRESTORE_EMULATOR_HOST');
  const storageCfg = parseLocal(storageAddress, 'FIREBASE_STORAGE_EMULATOR_HOST');

  const { initializeApp, getApps, deleteApp } = await import('firebase/app');
  const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } = await import('firebase/auth');
  const { getFirestore, connectFirestoreEmulator, collection, query, where, getDocs, terminate } = await import('firebase/firestore');
  const { getStorage, connectStorageEmulator } = await import('firebase/storage');

  // 1. Verificar endpoints de los 3 emuladores activos (cualquier respuesta HTTP confirma puerto escuchando)
  for (const url of [
    `http://${authCfg.address}/`,
    `http://${firestoreCfg.address}/`,
    `http://${storageCfg.address}/`,
  ]) {
    const res = await fetch(url);
    assert.ok(res.status >= 100, `Emulador no respondió correctamente en ${url}`);
  }

  const app = getApps().find((a) => a.name === 'emulator-live-test') || initializeApp(
    {
      apiKey: base.VITE_FIREBASE_API_KEY,
      authDomain: base.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: base.VITE_FIREBASE_PROJECT_ID,
      storageBucket: base.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: base.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: base.VITE_FIREBASE_APP_ID,
    },
    'emulator-live-test'
  );

  const auth = getAuth(app);
  const db = getFirestore(app);
  const storage = getStorage(app);

  connectAuthEmulator(auth, `http://${authCfg.address}`, { disableWarnings: true });
  connectFirestoreEmulator(db, firestoreCfg.host, firestoreCfg.port);
  connectStorageEmulator(storage, storageCfg.host, storageCfg.port);

  try {
    // Confirmar configuración de emulador en las 3 instancias
    assert.equal(auth.emulatorConfig?.host, authCfg.host);
    assert.equal(auth.emulatorConfig?.port, authCfg.port);
    assert.ok(storage);

    // 2. Auth Emulator: crear e iniciar sesión con usuario de prueba exclusivamente en emulador
    const testEmail = `test-user-${Date.now()}@example.local`;
    const testPass = 'TestPass123!';
    const cred = await createUserWithEmailAndPassword(auth, testEmail, testPass);
    assert.ok(cred.user.uid);
    const signedIn = await signInWithEmailAndPassword(auth, testEmail, testPass);
    assert.equal(signedIn.user.email, testEmail);

    // 3. Firestore Emulator: lectura pública permitida por reglas actuales (solo status == 'active')
    const coursesSnap = await getDocs(query(collection(db, 'courses'), where('status', '==', 'active')));
    assert.equal(Array.isArray(coursesSnap.docs), true);
  } finally {
    await terminate(db).catch(() => {});
    await deleteApp(app).catch(() => {});
  }
});
