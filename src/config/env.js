/**
 * Módulo de Validación de Variables de Entorno y Selector Explícito de Entornos.
 * Entornos soportados: 'development' | 'ci' | 'preview' | 'production'.
 * Prohibido cualquier fallback silencioso entre entornos.
 */
import {
  OFFICIAL_PROD_PROJECT_ID,
  ALLOWED_APP_ENVS,
  resolveAppEnv,
} from './appEnvResolver.js';

export { OFFICIAL_PROD_PROJECT_ID, ALLOWED_APP_ENVS, resolveAppEnv };

const requiredEnvVars = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
];

function parseHostPort(rawValue, defaultHost, defaultPort, serviceName) {
  const value = (rawValue || `${defaultHost}:${defaultPort}`).trim();
  const [host, portStr] = value.split(':');
  const port = Number(portStr);

  if (!host || !['127.0.0.1', 'localhost'].includes(host)) {
    throw new Error(
      `❌ Error de Aislamiento (${serviceName}): El host del emulador debe ser local (127.0.0.1 o localhost). Recibido: "${value}"`
    );
  }
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(
      `❌ Error de Configuración (${serviceName}): Puerto de emulador inválido en "${value}".`
    );
  }
  return { host, port, address: `${host}:${port}` };
}

export function validateEnv(sourceEnv = import.meta.env) {
  const appEnv = resolveAppEnv(sourceEnv);
  const isDev = Boolean(sourceEnv?.DEV);
  const rawUseEmulators = sourceEnv?.VITE_USE_EMULATORS;

  // Bloquear explícitamente el entorno preview mientras no exista Firebase Staging
  if (appEnv === 'preview') {
    if (sourceEnv?.VITE_FIREBASE_PROJECT_ID === OFFICIAL_PROD_PROJECT_ID) {
      throw new Error(
        `❌ Bloqueo de Aislamiento (Preview): Prohibido conectar compilaciones Preview de Cloudflare al proyecto oficial de producción "${OFFICIAL_PROD_PROJECT_ID}".`
      );
    }
    throw new Error(
      '❌ Bloqueo de Aislamiento (Preview): Firebase está deshabilitado en compilaciones Preview hasta configurar un proyecto Staging independiente.'
    );
  }

  const missing = requiredEnvVars.filter((varName) => !sourceEnv?.[varName]);
  if (missing.length > 0) {
    const errorMsg = `❌ Error Crítico de Configuración: Faltan las siguientes variables de entorno:\n - ${missing.join('\n - ')}\n\nCopia .env.example a .env.local y configura las variables requeridas.`;
    console.error(errorMsg);
    throw new Error(errorMsg);
  }

  const projectId = String(sourceEnv.VITE_FIREBASE_PROJECT_ID).trim();

  if (appEnv === 'development' || appEnv === 'ci') {
    if (rawUseEmulators === 'false') {
      throw new Error(
        `❌ Error Crítico de Aislamiento: En entorno "${appEnv}" está prohibido desactivar Firebase Emulator Suite (VITE_USE_EMULATORS=false).`
      );
    }

    const emulators = {
      auth: parseHostPort(sourceEnv?.VITE_FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1', 9099, 'Auth'),
      firestore: parseHostPort(sourceEnv?.VITE_FIRESTORE_EMULATOR_HOST, '127.0.0.1', 8080, 'Firestore'),
      storage: parseHostPort(sourceEnv?.VITE_STORAGE_EMULATOR_HOST, '127.0.0.1', 9199, 'Storage'),
    };

    return {
      appEnv,
      isDev,
      useEmulators: true,
      allowFirebaseInit: true,
      emulators,
      appCheckSiteKey: null,
      apiKey: sourceEnv.VITE_FIREBASE_API_KEY,
      authDomain: sourceEnv.VITE_FIREBASE_AUTH_DOMAIN,
      projectId,
      storageBucket: sourceEnv.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: sourceEnv.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: sourceEnv.VITE_FIREBASE_APP_ID,
    };
  }

  // Entorno 'production'
  if (rawUseEmulators === 'true') {
    throw new Error(
      '❌ Error de Configuración: En entorno "production" está prohibido habilitar emuladores (VITE_USE_EMULATORS=true).'
    );
  }

  if (projectId !== OFFICIAL_PROD_PROJECT_ID) {
    throw new Error(
      `❌ Error Crítico de Producción: El proyecto configurado ("${projectId}") no coincide con el proyecto oficial "${OFFICIAL_PROD_PROJECT_ID}".`
    );
  }

  const rawAppCheckSiteKey = sourceEnv?.VITE_APP_CHECK_SITE_KEY
    ? String(sourceEnv.VITE_APP_CHECK_SITE_KEY).trim()
    : '';

  if (!rawAppCheckSiteKey) {
    console.warn(
      '⚠️ Advertencia de Configuración: VITE_APP_CHECK_SITE_KEY no está definida en producción; Firebase App Check permanecerá inactivo hasta configurarla.'
    );
  }

  return {
    appEnv: 'production',
    isDev: false,
    useEmulators: false,
    allowFirebaseInit: true,
    emulators: null,
    appCheckSiteKey: rawAppCheckSiteKey || null,
    apiKey: sourceEnv.VITE_FIREBASE_API_KEY,
    authDomain: sourceEnv.VITE_FIREBASE_AUTH_DOMAIN,
    projectId,
    storageBucket: sourceEnv.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: sourceEnv.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: sourceEnv.VITE_FIREBASE_APP_ID,
  };
}

export const env = typeof import.meta !== 'undefined' && import.meta.env
  ? validateEnv(import.meta.env)
  : null;
