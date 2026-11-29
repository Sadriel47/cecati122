import path from 'node:path';
import { OFFICIAL_PROD_PROJECT_ID } from '../../src/config/env.js';

export const EXPECTED_PROD_PROJECT_ID = OFFICIAL_PROD_PROJECT_ID;

export const ALLOWED_COLLECTIONS = Object.freeze([
  'courses',
  'posts',
  'testimonials',
  'preRegistrations',
  'categories',
  'specialties',
]);

export const ALLOWED_SINGLETON_DOCS = Object.freeze([
  'settings/contact',
]);

export const FORBIDDEN_COLLECTIONS = Object.freeze([
  'users',
  'registrations',
  'system',
  'adminUsers',
  'adminAuditLogs',
]);

export const DEFAULT_SNAPSHOT_ROOT = path.resolve('.tmp/snapshots');

/**
 * Valida estrictamente que el lector de producción apunte solo a cecati122-c7cfb
 * y no tenga activas variables de emulador ni un proyecto distinto.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ project_id?: string }} [serviceAccount]
 * @param {{ projectId?: string }} [options]
 */
export function validateProductionReaderEnv(env = process.env, serviceAccount = null, options = {}) {
  if (
    env.FIREBASE_AUTH_EMULATOR_HOST ||
    env.FIRESTORE_EMULATOR_HOST ||
    env.FIREBASE_STORAGE_EMULATOR_HOST
  ) {
    throw new Error(
      '❌ [FAIL-CLOSED] Variables de emulador detectadas. El lector de producción prohíbe mezclar configuración de emuladores.'
    );
  }

  if (!serviceAccount || typeof serviceAccount !== 'object' || !serviceAccount.project_id) {
    throw new Error('❌ [FAIL-CLOSED] Se requiere un descriptor de proyecto válido (project_id).');
  }

  if (serviceAccount.project_id !== EXPECTED_PROD_PROJECT_ID) {
    throw new Error(
      `❌ [FAIL-CLOSED] El project_id de credenciales ("${serviceAccount.project_id}") no coincide con "${EXPECTED_PROD_PROJECT_ID}".`
    );
  }

  const requestedProject = String(
    options.projectId || env.GCLOUD_PROJECT || env.GOOGLE_CLOUD_PROJECT || env.FIREBASE_PROJECT_ID || EXPECTED_PROD_PROJECT_ID
  ).trim();

  if (requestedProject !== EXPECTED_PROD_PROJECT_ID) {
    throw new Error(
      `❌ [FAIL-CLOSED] Proyecto solicitado ("${requestedProject}") distinto del oficial "${EXPECTED_PROD_PROJECT_ID}".`
    );
  }

  return {
    mode: 'production-read-only',
    projectId: EXPECTED_PROD_PROJECT_ID,
  };
}

/**
 * Crea una fachada estrictamente de solo lectura sobre Firestore y Storage Admin SDK.
 * No expone ningún método de escritura, actualización, eliminación ni subida.
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {import('firebase-admin/storage').Storage | null} storage
 */
export function createReadOnlyFirebaseReader(db, storage = null) {
  if (!db) {
    throw new Error('❌ Se requiere instancia de Firestore para el lector de solo lectura.');
  }

  return Object.freeze({
    readOnly: true,

    async readCollection(collectionName) {
      if (!ALLOWED_COLLECTIONS.includes(collectionName)) {
        throw new Error(`❌ Colección no autorizada para exportación: "${collectionName}".`);
      }
      const snap = await db.collection(collectionName).get();
      return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
    },

    async readSingletonDoc(docPath) {
      if (!ALLOWED_SINGLETON_DOCS.includes(docPath)) {
        throw new Error(`❌ Documento singleton no autorizado para exportación: "${docPath}".`);
      }
      const snap = await db.doc(docPath).get();
      return snap.exists ? { id: snap.id, path: docPath, data: snap.data() } : null;
    },

    async inspectStorageBucket(bucketName) {
      if (!storage || !bucketName) {
        return {
          bucket: bucketName || null,
          state: 'unverifiable_configuration',
          exists: false,
          objectCount: null,
          objects: [],
          error: 'Storage no configurado.',
        };
      }

      const bucket = storage.bucket(bucketName);
      try {
        await bucket.getMetadata();
      } catch (metaErr) {
        const msg = String(metaErr?.message || metaErr);
        const isNotFound = metaErr?.code === 404 || /does not exist/i.test(msg);
        const isForbidden = metaErr?.code === 403 || /permission|forbidden|unauthorized/i.test(msg);
        return {
          bucket: bucketName,
          state: isNotFound ? 'does_not_exist' : isForbidden ? 'unverifiable_permissions' : 'error',
          exists: false,
          objectCount: null,
          objects: [],
          error: msg,
        };
      }

      try {
        const [files] = await bucket.getFiles({ maxResults: 500 });
        const objects = files.map((f) => ({
          name: f.name,
          size: Number(f.metadata?.size || 0),
          contentType: f.metadata?.contentType || 'application/octet-stream',
          md5Hash: f.metadata?.md5Hash || null,
        }));
        return {
          bucket: bucketName,
          state: objects.length === 0 ? 'confirmed_empty' : 'confirmed_with_objects',
          exists: true,
          objectCount: objects.length,
          objects,
          error: null,
        };
      } catch (listErr) {
        return {
          bucket: bucketName,
          state: 'unverifiable_permissions',
          exists: true,
          objectCount: null,
          objects: [],
          error: String(listErr?.message || listErr),
        };
      }
    },
  });
}
