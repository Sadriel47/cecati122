import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
} from 'firebase/firestore';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { env, OFFICIAL_PROD_PROJECT_ID } from '../config/env';
import { initFirebaseAppCheck } from './appCheck.js';

if (!env || !env.allowFirebaseInit) {
  throw new Error('❌ Error Crítico: Entorno no autorizado para inicializar Firebase.');
}

if (env.appEnv === 'production' && env.projectId !== OFFICIAL_PROD_PROJECT_ID) {
  throw new Error(`❌ Error Crítico: Proyecto inválido en producción (${env.projectId}).`);
}

if ((env.appEnv === 'development' || env.appEnv === 'ci') && !env.useEmulators) {
  throw new Error('❌ Error Crítico: Los emuladores son obligatorios en desarrollo y CI.');
}

const firebaseConfig = {
  apiKey: env.apiKey,
  authDomain: env.authDomain,
  projectId: env.projectId,
  storageBucket: env.storageBucket,
  messagingSenderId: env.messagingSenderId,
  appId: env.appId,
};

// Inicialización Singleton de App
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
export const appCheck = initFirebaseAppCheck(app, env).appCheck || null;

// En desarrollo con emuladores no se usa persistencia offline de producción
// para evitar mezclar datos remotos con datos locales emulados.
let db;
if (env.useEmulators) {
  db = getFirestore(app);
} else {
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
  } catch {
    db = getFirestore(app);
  }
}

export const auth = getAuth(app);

// Conexión obligatoria a Firebase Emulator Suite antes de cualquier operación
if (env.useEmulators) {
  if (!env.emulators?.auth || !env.emulators?.firestore || !env.emulators?.storage) {
    throw new Error('❌ Error Crítico: Configuración de emuladores incompleta en entorno DEV.');
  }

  connectAuthEmulator(auth, `http://${env.emulators.auth.address}`, {
    disableWarnings: true,
  });
  connectFirestoreEmulator(db, env.emulators.firestore.host, env.emulators.firestore.port);
}

/**
 * Verifica que los emuladores configurados respondan localmente.
 * Lanza error explícito si algún emulador no está disponible (sin fallback a producción).
 */
export async function assertEmulatorsReady(timeoutMs = 2500) {
  if (!env.useEmulators) {
    return { mode: 'production', ok: true };
  }

  const checks = [
    { name: 'Auth Emulator', url: `http://${env.emulators.auth.address}/` },
    { name: 'Firestore Emulator', url: `http://${env.emulators.firestore.address}/` },
    { name: 'Storage Emulator', url: `http://${env.emulators.storage.address}/` },
  ];

  await Promise.all(
    checks.map(async ({ name, url }) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        await fetch(url, { method: 'GET', signal: controller.signal });
      } catch (err) {
        throw new Error(
          `❌ ${name} no disponible en ${url}. Inicia Firebase Emulator Suite (npm run emulators) antes de ejecutar en desarrollo. Detalle: ${err?.message || err}`
        );
      } finally {
        clearTimeout(timer);
      }
    })
  );

  return { mode: 'emulators', ok: true };
}

export { db, app };
