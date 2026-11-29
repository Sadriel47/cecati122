import { OFFICIAL_PROD_PROJECT_ID } from '../../src/config/env.js';

export const ALLOWED_EMULATOR_HOSTS = new Set(['127.0.0.1', 'localhost']);
export const EMULATOR_PROJECT_ID = OFFICIAL_PROD_PROJECT_ID;

/**
 * Parsea y valida un host:port de emulador exigiendo loopback local.
 * @param {string | undefined} rawValue
 * @param {string} varName
 * @returns {{ host: string, port: number, address: string }}
 */
export function parseLocalEmulatorHost(rawValue, varName) {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    throw new Error(`❌ [FAIL-CLOSED] La variable ${varName} es obligatoria y debe apuntar a un emulador local.`);
  }

  const trimmed = rawValue.trim();
  if (trimmed.includes('://') || trimmed.includes('/')) {
    throw new Error(`❌ [FAIL-CLOSED] ${varName} ("${trimmed}") no debe incluir protocolo ni rutas; use formato host:puerto.`);
  }

  const parts = trimmed.split(':');
  if (parts.length !== 2) {
    throw new Error(`❌ [FAIL-CLOSED] ${varName} ("${trimmed}") debe tener formato host:puerto.`);
  }

  const [host, portStr] = parts;
  if (!ALLOWED_EMULATOR_HOSTS.has(host)) {
    throw new Error(
      `❌ [FAIL-CLOSED] ${varName} apunta a "${host}". Solo se permiten hosts locales (${Array.from(ALLOWED_EMULATOR_HOSTS).join(', ')}).`
    );
  }

  const port = Number(portStr);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`❌ [FAIL-CLOSED] Puerto inválido en ${varName}: "${portStr}".`);
  }

  return { host, port, address: `${host}:${port}` };
}

/**
 * Valida estrictamente que el entorno de ejecución sea exclusivamente Firebase Emulator Suite local.
 * No existe parámetro ni flag para desactivar estas protecciones.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ projectId?: string }} [options]
 */
export function validateEmulatorEnv(env = process.env, options = {}) {
  const nodeEnv = String(env.NODE_ENV || '').trim().toLowerCase();
  const viteAppEnv = String(env.VITE_APP_ENV || '').trim().toLowerCase();
  const cfPages = String(env.CF_PAGES || env.VITE_CF_PAGES || '').trim();

  if (nodeEnv === 'production' || viteAppEnv === 'production' || cfPages === '1') {
    throw new Error(
      '❌ [FAIL-CLOSED] Ejecución rechazada: se detectó un entorno de producción o despliegue (NODE_ENV/VITE_APP_ENV/CF_PAGES).'
    );
  }

  if (env.GOOGLE_APPLICATION_CREDENTIALS && String(env.GOOGLE_APPLICATION_CREDENTIALS).trim() !== '') {
    throw new Error(
      '❌ [FAIL-CLOSED] Ejecución rechazada: GOOGLE_APPLICATION_CREDENTIALS no debe estar definida en operaciones exclusivas de emulador.'
    );
  }

  const auth = parseLocalEmulatorHost(env.FIREBASE_AUTH_EMULATOR_HOST, 'FIREBASE_AUTH_EMULATOR_HOST');
  const firestore = parseLocalEmulatorHost(env.FIRESTORE_EMULATOR_HOST, 'FIRESTORE_EMULATOR_HOST');

  const projectId = String(
    options.projectId || env.GCLOUD_PROJECT || env.GOOGLE_CLOUD_PROJECT || env.FIREBASE_PROJECT_ID || EMULATOR_PROJECT_ID
  ).trim();

  if (projectId !== EMULATOR_PROJECT_ID) {
    throw new Error(
      `❌ [FAIL-CLOSED] Proyecto "${projectId}" no coincide con el proyecto de emuladores configurado ("${EMULATOR_PROJECT_ID}").`
    );
  }

  return {
    mode: 'emulator',
    projectId,
    auth,
    firestore,
  };
}

/**
 * Comprueba que Auth Emulator y Firestore Emulator respondan localmente antes de inicializar Admin SDK.
 * @param {{ auth: { address: string }, firestore: { address: string } }} config
 * @param {number} [timeoutMs]
 */
export async function assertEmulatorsReachable(config, timeoutMs = 2500) {
  const targets = [
    { name: 'Auth Emulator', url: `http://${config.auth.address}/` },
    { name: 'Firestore Emulator', url: `http://${config.firestore.address}/` },
  ];

  await Promise.all(
    targets.map(async ({ name, url }) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        await fetch(url, { method: 'GET', signal: controller.signal });
      } catch (err) {
        throw new Error(
          `❌ [FAIL-CLOSED] ${name} no responde en ${url}. Inicia Firebase Emulator Suite antes de ejecutar el bootstrap. Detalle: ${err?.message || err}`
        );
      } finally {
        clearTimeout(timer);
      }
    })
  );
}
