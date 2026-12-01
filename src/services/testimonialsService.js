import { 
  collection, 
  getDocs, 
  getDoc, 
  doc, 
  setDoc,
  updateDoc, 
  deleteDoc, 
  query, 
  where, 
  serverTimestamp 
} from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { getFirebaseStorageContext } from '../firebase/storage.js';
import { compressImage } from '../utils/imageCompressor.js';
import { isFirebaseStorageUrlOrPath, resolveNextVersionedImageTarget } from '../utils/storageUtils.js';
import { validateCourseImageFile } from '../utils/imageUtils.js';

const TESTIMONIALS_COLLECTION = 'testimonials';

let testimonialsCache = {};
let testimonialsCacheTimestamps = {};
const CACHE_TTL_MS = 12 * 60 * 1000;
const ADMIN_CACHE_TTL_MS = 5 * 60 * 1000;

let adminTestimonialsCache = null;
let adminTestimonialsTimestamp = 0;
let inFlightAdminTestimonials = null;
let adminTestimonialsEpoch = 0;

export function clearAdminTestimonialsCache() {
  adminTestimonialsCache = null;
  adminTestimonialsTimestamp = 0;
  inFlightAdminTestimonials = null;
  adminTestimonialsEpoch += 1;
}

export function clearTestimonialsCache() {
  testimonialsCache = {};
  testimonialsCacheTimestamps = {};
  clearAdminTestimonialsCache();
}

export const defaultTestimonials = [];

export async function seedDefaultTestimonialsToFirestore() {
  return [];
}

/**
 * Sube la foto/avatar de un estudiante a Firebase Storage tras validar y comprimir.
 */
export async function uploadTestimonialAvatar(file, deps = {}, uploadOptions = {}) {
  if (!file) return { url: '', path: '' };

  const fileCheck = validateCourseImageFile(file);
  if (!fileCheck.isValid) {
    throw new Error(fileCheck.error);
  }

  const needsDynamicStorage = !deps.storageInstance || !deps.refFn || !deps.uploadBytesFn || !deps.getDownloadURLFn;
  const storageCtx = needsDynamicStorage ? await getFirebaseStorageContext() : null;

  const {
    storageInstance = storageCtx?.storage,
    compressFn = compressImage,
    refFn = storageCtx?.ref,
    uploadBytesFn = storageCtx?.uploadBytes,
    getDownloadURLFn = storageCtx?.getDownloadURL,
    generateVersionId,
  } = deps;

  const optimizedFile = await compressFn(file);
  const timestamp = Date.now();
  const cleanFileName = (optimizedFile.name || file.name || 'avatar.jpg').replace(/[^a-zA-Z0-9.-]/g, '_');

  let storagePath = uploadOptions?.targetPath || deps?.targetPath || '';
  if (!storagePath) {
    if (uploadOptions?.docId) {
      storagePath = resolveNextVersionedImageTarget({
        currentImage: uploadOptions.currentImage ?? null,
        folder: 'testimonials',
        docId: uploadOptions.docId,
        versionId: uploadOptions.versionId,
        generateVersionId,
      }).path;
    } else {
      storagePath = `testimonials/${timestamp}_${cleanFileName}`;
    }
  }

  const storageRef = refFn(storageInstance, storagePath);

  const snapshot = await uploadBytesFn(storageRef, optimizedFile);
  const downloadUrl = await getDownloadURLFn(snapshot.ref);

  return {
    url: downloadUrl,
    path: storagePath,
  };
}

/**
 * Elimina un avatar de testimonio de Firebase Storage (ignora URLs externas).
 */
export async function deleteTestimonialAvatar(storagePathOrUrl, deps = {}) {
  if (!isFirebaseStorageUrlOrPath(storagePathOrUrl, 'testimonials')) {
    return { deleted: false };
  }

  const needsDynamicStorage = !deps.storageInstance || !deps.refFn || !deps.deleteObjectFn;
  const storageCtx = needsDynamicStorage ? await getFirebaseStorageContext() : null;

  const {
    storageInstance = storageCtx?.storage,
    refFn = storageCtx?.ref,
    deleteObjectFn = storageCtx?.deleteObject,
  } = deps;

  try {
    const imageRef = refFn(storageInstance, storagePathOrUrl);
    await deleteObjectFn(imageRef);
    return { deleted: true };
  } catch (err) {
    if (err?.code === 'storage/object-not-found') {
      return { deleted: false };
    }
    const warning = `No se pudo limpiar el avatar anterior en Storage: ${err?.message || 'error desconocido'}`;
    console.warn(warning);
    return { deleted: false, warning };
  }
}

/**
 * Obtiene testimonios publicados para la vista pública (con caché TTL).
 * Propaga errores de Firestore en lugar de devolver [].
 */
export async function getTestimonials(deps = {}) {
  const cacheKey = 'public_all';
  const now = Date.now();

  if (!deps.getDocsFn && testimonialsCache[cacheKey] && testimonialsCacheTimestamps[cacheKey] && (now - testimonialsCacheTimestamps[cacheKey] < CACHE_TTL_MS)) {
    return testimonialsCache[cacheKey];
  }

  const {
    firestoreDb = db,
    collectionFn = collection,
    queryFn = query,
    whereFn = where,
    getDocsFn = getDocs,
  } = deps;

  const refCol = collectionFn(firestoreDb, TESTIMONIALS_COLLECTION);
  const q = queryFn(refCol, whereFn('status', '==', 'published'));

  const querySnapshot = await getDocsFn(q);
  const list = [];
  querySnapshot.forEach((snap) => {
    list.push({ id: snap.id, ...snap.data() });
  });

  if (!deps.getDocsFn) {
    testimonialsCache[cacheKey] = list;
    testimonialsCacheTimestamps[cacheKey] = now;
  }

  return list;
}

/**
 * Obtiene todos los testimonios para el panel administrativo.
 * Propaga errores de Firestore en lugar de devolver [].
 */
export async function getAllTestimonialsAdmin(deps = {}) {
  const {
    forceRefresh = false,
    firestoreDb = db,
    collectionFn = collection,
    getDocsFn = getDocs,
  } = deps;

  const useCache = !deps.getDocsFn || deps.useCache === true;
  const now = Date.now();

  if (useCache && !forceRefresh) {
    if (adminTestimonialsCache && adminTestimonialsTimestamp && (now - adminTestimonialsTimestamp < ADMIN_CACHE_TTL_MS)) {
      return adminTestimonialsCache;
    }
    if (inFlightAdminTestimonials) {
      return inFlightAdminTestimonials;
    }
  }

  if (useCache && forceRefresh) {
    adminTestimonialsEpoch += 1;
    adminTestimonialsCache = null;
    adminTestimonialsTimestamp = 0;
  }

  const requestEpoch = adminTestimonialsEpoch;

  const executeQuery = async () => {
    const refCol = collectionFn(firestoreDb, TESTIMONIALS_COLLECTION);
    const querySnapshot = await getDocsFn(refCol);
    const list = [];
    querySnapshot.forEach((snap) => {
      list.push({ id: snap.id, ...snap.data() });
    });

    if (useCache && requestEpoch === adminTestimonialsEpoch) {
      adminTestimonialsCache = list;
      adminTestimonialsTimestamp = Date.now();
    }

    return list;
  };

  if (!useCache) {
    return executeQuery();
  }

  const promise = executeQuery().finally(() => {
    if (inFlightAdminTestimonials === promise) {
      inFlightAdminTestimonials = null;
    }
  });
  inFlightAdminTestimonials = promise;
  return promise;
}

const DEFINITE_FIRESTORE_REJECTION_CODES = new Set([
  'permission-denied',
  'invalid-argument',
  'failed-precondition',
  'not-found',
  'already-exists',
  'out-of-range',
  'unimplemented',
  'unauthenticated',
]);

function isDefiniteFirestoreWriteRejection(error) {
  const rawCode = typeof error?.code === 'string' ? error.code.trim().toLowerCase() : '';
  const normalizedCode = rawCode.startsWith('firestore/') ? rawCode.slice(10) : rawCode;
  return DEFINITE_FIRESTORE_REJECTION_CODES.has(normalizedCode);
}

/**
 * Guarda (crea o actualiza) un testimonio en Firestore usando rutas versionadas A/B
 * sin sobrescribir ni borrar avatares previos tras una actualización exitosa.
 */
export async function saveTestimonial(testimonialData, avatarFile = null, deps = {}) {
  const {
    firestoreDb = db,
    docFn = doc,
    getDocFn = getDoc,
    setDocFn = setDoc,
    updateDocFn = updateDoc,
    collectionFn = collection,
    serverTimestampFn = serverTimestamp,
    uploadAvatarFn = (file, uploadOpts) => uploadTestimonialAvatar(file, deps, uploadOpts),
    deleteAvatarFn = (url) => deleteTestimonialAvatar(url, deps),
    generateVersionId,
  } = deps;

  const studentName = String(testimonialData.studentName || '').trim();
  if (!studentName) {
    throw new Error('El nombre del alumno es obligatorio.');
  }

  const isEditing = Boolean(testimonialData.id);
  const newDocRef = isEditing ? null : docFn(collectionFn(firestoreDb, TESTIMONIALS_COLLECTION));
  const targetDocId = isEditing ? testimonialData.id : newDocRef.id;

  const rawPreviousAvatar = testimonialData.previousAvatar ?? testimonialData.previousImage;
  const hasExplicitPreviousAvatar =
    typeof rawPreviousAvatar === 'string' && rawPreviousAvatar.trim().length > 0;

  let previousAvatarUrl = hasExplicitPreviousAvatar ? rawPreviousAvatar.trim() : '';
  if (isEditing && avatarFile && !hasExplicitPreviousAvatar) {
    try {
      const existingSnap = await getDocFn(docFn(firestoreDb, TESTIMONIALS_COLLECTION, testimonialData.id));
      if (existingSnap.exists()) {
        const data = existingSnap.data();
        previousAvatarUrl = data.avatar || data.avatarUrl || data.storagePath || '';
      }
    } catch (readError) {
      throw new Error(
        `No se pudo verificar el avatar actual del testimonio antes de actualizar: ${readError?.message || 'error de lectura'}`,
        { cause: readError }
      );
    }
  }

  let uploadedResult = null;
  let avatarUrl = typeof testimonialData.avatar === 'string' ? testimonialData.avatar.trim() : '';

  if (avatarFile) {
    const target = resolveNextVersionedImageTarget({
      currentImage: isEditing ? previousAvatarUrl : null,
      folder: 'testimonials',
      docId: targetDocId,
      generateVersionId,
    });
    uploadedResult = await uploadAvatarFn(avatarFile, {
      targetPath: target.path,
      docId: targetDocId,
      slot: target.slot,
      versionId: target.versionId,
    });
    avatarUrl = uploadedResult.url;
  }

  const finalAvatar = avatarUrl || '/assets/img/testimonial-profile-1.png';

  const payload = {
    studentName,
    roleOrCourse: testimonialData.roleOrCourse || 'Alumno',
    title: testimonialData.title || '',
    comment: testimonialData.comment || '',
    rating: Number(testimonialData.rating) || 5,
    avatar: finalAvatar,
    status: testimonialData.status || 'published',
    updatedAt: serverTimestampFn(),
  };

  let savedResult;
  try {
    if (isEditing) {
      const docRef = docFn(firestoreDb, TESTIMONIALS_COLLECTION, testimonialData.id);
      await updateDocFn(docRef, payload);
      savedResult = { id: testimonialData.id, ...payload };
    } else {
      payload.createdAt = serverTimestampFn();
      await setDocFn(newDocRef, payload);
      savedResult = { id: newDocRef.id, ...payload };
    }
    clearTestimonialsCache();
  } catch (error) {
    if (uploadedResult?.path) {
      if (isDefiniteFirestoreWriteRejection(error)) {
        await deleteAvatarFn(uploadedResult.path).catch(() => {});
      } else {
        console.warn(
          `[testimonialsService] Error ambiguo al guardar en Firestore; se conserva el nuevo avatar potencialmente huérfano: ${uploadedResult.path}`
        );
      }
    }
    console.error("Error al guardar testimonio en Firestore:", error);
    throw error;
  }

  // En esta fase (7.2.3.5.3) no se elimina el avatar anterior tras una actualización exitosa.
  return savedResult;
}

/**
 * Elimina un testimonio de Firestore y posteriormente limpia su avatar en Storage.
 */
export async function deleteTestimonial(id, avatarUrl = null, deps = {}) {
  const {
    firestoreDb = db,
    docFn = doc,
    getDocFn = getDoc,
    deleteDocFn = deleteDoc,
    deleteAvatarFn = (url) => deleteTestimonialAvatar(url, deps),
  } = deps;

  try {
    const docRef = docFn(firestoreDb, TESTIMONIALS_COLLECTION, id);
    let urlToDelete = avatarUrl;

    if (!urlToDelete) {
      const docSnap = await getDocFn(docRef);
      if (docSnap.exists()) {
        const data = docSnap.data();
        urlToDelete = data.avatar || data.avatarUrl || data.storagePath || null;
      }
    }

    await deleteDocFn(docRef);
    clearTestimonialsCache();

    let storageCleanupWarning;
    if (isFirebaseStorageUrlOrPath(urlToDelete, 'testimonials')) {
      const cleanup = await deleteAvatarFn(urlToDelete);
      if (cleanup?.warning) {
        storageCleanupWarning = cleanup.warning;
      }
    }

    return storageCleanupWarning ? { ok: true, storageCleanupWarning } : true;
  } catch (error) {
    console.error("Error al eliminar testimonio de Firestore:", error);
    throw error;
  }
}

/**
 * Cambia el estado (published / draft) de un testimonio
 */
export async function toggleTestimonialStatus(id, currentStatus, deps = {}) {
  const {
    firestoreDb = db,
    docFn = doc,
    updateDocFn = updateDoc,
    serverTimestampFn = serverTimestamp,
  } = deps;

  try {
    const newStatus = currentStatus === 'published' ? 'draft' : 'published';
    const docRef = docFn(firestoreDb, TESTIMONIALS_COLLECTION, id);
    await updateDocFn(docRef, { status: newStatus, updatedAt: serverTimestampFn() });
    clearTestimonialsCache();
    return newStatus;
  } catch (error) {
    console.error("Error al cambiar estado de testimonio:", error);
    throw error;
  }
}
