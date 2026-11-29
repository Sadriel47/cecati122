import {
  collection,
  addDoc,
  getDocs,
  doc,
  updateDoc,
  writeBatch,
  query,
  orderBy,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../firebase/config.js';
import {
  sanitizeInput,
  validateRegistrationSchema,
  rateLimitCheck,
  recordRegistrationTimestamp,
} from '../utils/securityUtils.js';

const REGISTRATIONS_COLLECTION = 'preRegistrations';
const ADMIN_CACHE_TTL_MS = 5 * 60 * 1000;

let registrationsCache = null;
let registrationsTimestamp = 0;
let inFlightRegistrations = null;
let registrationsEpoch = 0;

export function clearRegistrationsCache() {
  registrationsCache = null;
  registrationsTimestamp = 0;
  inFlightRegistrations = null;
  registrationsEpoch += 1;
}

export const defaultRegistrations = [];

export async function seedDefaultRegistrationsToFirestore() {
  return [];
}

function toControlledRegistrationError(error, fallbackMessage) {
  const code = error?.code || '';
  const rawMessage = String(error?.message || '');
  const isAppCheckError =
    code === 'appCheck/fetch-status-error' ||
    code === 'appCheck/throttled' ||
    code === 'appCheck/recaptcha-error' ||
    /app.?check|attestation/i.test(rawMessage);

  let message = fallbackMessage;
  if (isAppCheckError) {
    message = 'No fue posible verificar la seguridad de la solicitud (App Check). Recarga la página o desactiva bloqueadores de scripts e inténtalo de nuevo.';
  } else if (code === 'permission-denied') {
    message = 'No fue posible registrar tu solicitud por restricciones de permisos.';
  } else if (code === 'unavailable') {
    message = 'Sin conexión con el servidor en este momento. Inténtalo de nuevo.';
  } else if (error?.message) {
    message = error.message;
  }
  const controlled = new Error(message);
  if (code) controlled.code = code;
  if (isAppCheckError) controlled.category = 'app-check';
  controlled.cause = error;
  return controlled;
}

/**
 * Registra una solicitud de pre-inscripción de un alumno en Firestore.
 * Propaga cualquier error real de Firestore sin simular éxito en localStorage.
 * @param {Object} registrationData
 * @param {Object} [deps]
 * @returns {Promise<Object>}
 */
export async function createPreRegistration(registrationData = {}, deps = {}) {
  const {
    firestoreDb = db,
    collectionFn = collection,
    addDocFn = addDoc,
    serverTimestampFn = serverTimestamp,
  } = deps;

  if (!rateLimitCheck('pre_registration', 3000)) {
    throw new Error('Por favor espera unos segundos antes de enviar otra solicitud.');
  }

  const rawPhone = (registrationData.phone || '').replace(/\D/g, '');

  const sanitizedData = {
    fullName: sanitizeInput(registrationData.fullName),
    phone: rawPhone,
    email: sanitizeInput(registrationData.email).toLowerCase(),
    courseId: sanitizeInput(registrationData.courseId),
    courseTitle: sanitizeInput(registrationData.courseTitle),
  };

  const validation = validateRegistrationSchema(sanitizedData);
  if (!validation.isValid) {
    throw new Error(validation.errors[0]);
  }

  if (!firestoreDb) {
    throw new Error('Servicio de base de datos no disponible para guardar el pre-registro.');
  }

  const payload = {
    ...sanitizedData,
    phone: validation.cleanPhone,
    status: 'PENDIENTE',
    createdAt: serverTimestampFn(),
  };

  try {
    const docRef = await addDocFn(collectionFn(firestoreDb, REGISTRATIONS_COLLECTION), payload);
    recordRegistrationTimestamp();
    clearRegistrationsCache();
    return { id: docRef.id, ...payload };
  } catch (error) {
    throw toControlledRegistrationError(
      error,
      'Ocurrió un error al guardar tu pre-registro. Inténtalo nuevamente.'
    );
  }
}

/**
 * Obtiene todas las solicitudes de pre-registro para el panel administrativo desde Firestore.
 * Incorpora caché en memoria (TTL 5 min), deduplicación y `forceRefresh`.
 * @param {Object} [deps]
 * @returns {Promise<Array<Object>>}
 */
export async function getRegistrations(deps = {}) {
  const {
    forceRefresh = false,
    firestoreDb = db,
    collectionFn = collection,
    queryFn = query,
    orderByFn = orderBy,
    getDocsFn = getDocs,
  } = deps;

  const useCache = !deps.getDocsFn || deps.useCache === true;
  const now = Date.now();

  if (useCache && !forceRefresh) {
    if (registrationsCache && registrationsTimestamp && (now - registrationsTimestamp < ADMIN_CACHE_TTL_MS)) {
      return registrationsCache;
    }
    if (inFlightRegistrations) {
      return inFlightRegistrations;
    }
  }

  if (useCache && forceRefresh) {
    registrationsEpoch += 1;
    registrationsCache = null;
    registrationsTimestamp = 0;
  }

  const requestEpoch = registrationsEpoch;

  const executeQuery = async () => {
    try {
      const q = queryFn(collectionFn(firestoreDb, REGISTRATIONS_COLLECTION), orderByFn('createdAt', 'desc'));
      const querySnapshot = await getDocsFn(q);
      const registrations = [];
      querySnapshot.forEach((docSnap) => {
        registrations.push({ id: docSnap.id, ...docSnap.data() });
      });

      if (useCache && requestEpoch === registrationsEpoch) {
        registrationsCache = registrations;
        registrationsTimestamp = Date.now();
      }

      return registrations;
    } catch (error) {
      throw toControlledRegistrationError(error, 'Error al obtener solicitudes de pre-registro.');
    }
  };

  if (!useCache) {
    return executeQuery();
  }

  const promise = executeQuery().finally(() => {
    if (inFlightRegistrations === promise) {
      inFlightRegistrations = null;
    }
  });
  inFlightRegistrations = promise;
  return promise;
}

export const getPreRegistrations = getRegistrations;

/**
 * Actualiza el estado de una solicitud de pre-registro (PENDIENTE -> CONTACTADO -> INSCRITO).
 * @param {string} id
 * @param {string} status
 * @param {Object} [deps]
 */
export async function updateRegistrationStatus(id, status, deps = {}) {
  const {
    firestoreDb = db,
    docFn = doc,
    updateDocFn = updateDoc,
    serverTimestampFn = serverTimestamp,
  } = deps;

  if (!id || typeof id !== 'string') {
    throw new Error('Se requiere el identificador del pre-registro.');
  }

  try {
    const docRef = docFn(firestoreDb, REGISTRATIONS_COLLECTION, id);
    await updateDocFn(docRef, { status, updatedAt: serverTimestampFn() });
    clearRegistrationsCache();
    return true;
  } catch (error) {
    throw toControlledRegistrationError(error, 'Error al actualizar estado de pre-registro.');
  }
}

const PURGE_BATCH_SIZE = 400;

/**
 * Elimina en lotes (máximo 400 por writeBatch) las solicitudes de pre-registro indicadas.
 * Valida y deduplica los IDs antes de escribir en Firestore.
 * @param {string[]} ids
 * @param {Object} [deps]
 * @returns {Promise<{ deletedIds: string[], count: number }>}
 */
export async function purgePreRegistrations(ids, deps = {}) {
  const {
    firestoreDb = db,
    docFn = doc,
    writeBatchFn = writeBatch,
  } = deps;

  if (!Array.isArray(ids) || ids.length === 0) {
    throw new Error('Se requiere una lista no vacía de identificadores para purgar.');
  }

  const uniqueIds = [];
  const seen = new Set();
  for (const rawId of ids) {
    if (typeof rawId !== 'string' || !rawId.trim()) {
      throw new Error('Se detectó un identificador de pre-registro inválido.');
    }
    const cleanId = rawId.trim();
    if (!seen.has(cleanId)) {
      seen.add(cleanId);
      uniqueIds.push(cleanId);
    }
  }

  const confirmedIds = [];

  for (let i = 0; i < uniqueIds.length; i += PURGE_BATCH_SIZE) {
    const chunk = uniqueIds.slice(i, i + PURGE_BATCH_SIZE);
    try {
      const batch = writeBatchFn(firestoreDb);

      chunk.forEach((id) => {
        const docRef = docFn(firestoreDb, REGISTRATIONS_COLLECTION, id);
        batch.delete(docRef);
      });

      await batch.commit();
      confirmedIds.push(...chunk);
    } catch (error) {
      if (confirmedIds.length > 0) {
        clearRegistrationsCache();
      }
      const controlled = toControlledRegistrationError(
        error,
        'Error al purgar solicitudes de pre-registro.'
      );
      controlled.partialPurge = confirmedIds.length > 0;
      controlled.deletedIds = [...confirmedIds];
      controlled.failedIds = uniqueIds.slice(confirmedIds.length);
      controlled.deletedCount = confirmedIds.length;
      controlled.requestedCount = uniqueIds.length;
      throw controlled;
    }
  }

  if (confirmedIds.length > 0) {
    clearRegistrationsCache();
  }

  return {
    status: 'complete',
    deletedIds: confirmedIds,
    failedIds: [],
    count: confirmedIds.length,
    requestedCount: uniqueIds.length,
  };
}
