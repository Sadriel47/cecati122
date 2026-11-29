import { app } from './config.js';
import { env } from '../config/env.js';

let storageContextPromise = null;

/**
 * Inicializa y retorna Firebase Storage de forma dinámica y única (singleton).
 * En desarrollo/CI conecta obligatoriamente al emulador de Storage sin fallback a producción.
 * @returns {Promise<{ storage: import('firebase/storage').FirebaseStorage, ref: Function, uploadBytes: Function, getDownloadURL: Function, deleteObject: Function }>}
 */
export async function getFirebaseStorageContext() {
  if (!storageContextPromise) {
    storageContextPromise = (async () => {
      try {
        if ((env.appEnv === 'development' || env.appEnv === 'ci') && !env.useEmulators) {
          throw new Error('❌ Error Crítico: Los emuladores de Storage son obligatorios en desarrollo y CI.');
        }

        const storageModule = await import('firebase/storage');
        const storageInstance = storageModule.getStorage(app);

        if (env.useEmulators) {
          if (!env.emulators?.storage?.host || !env.emulators?.storage?.port) {
            throw new Error('❌ Error Crítico: Configuración del emulador de Storage incompleta.');
          }
          storageModule.connectStorageEmulator(
            storageInstance,
            env.emulators.storage.host,
            env.emulators.storage.port
          );
        }

        return {
          storage: storageInstance,
          ref: storageModule.ref,
          uploadBytes: storageModule.uploadBytes,
          getDownloadURL: storageModule.getDownloadURL,
          deleteObject: storageModule.deleteObject,
        };
      } catch (err) {
        storageContextPromise = null;
        throw err;
      }
    })();
  }

  return storageContextPromise;
}
