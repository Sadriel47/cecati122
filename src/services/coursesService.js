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
  orderBy,
  startAfter,
  limit,
  documentId,
  serverTimestamp
} from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { getFirebaseStorageContext } from '../firebase/storage.js';
import { compressImage } from '../utils/imageCompressor.js';
import { isFirebaseStorageUrlOrPath, resolveNextVersionedImageTarget } from '../utils/storageUtils.js';
import { isValidImageSrc, validateCourseImageFile } from '../utils/imageUtils.js';
import { validateCourseSchema, TOGGLEABLE_COURSE_STATUSES } from '../utils/securityUtils.js';

const COURSES_COLLECTION = 'courses';

// Memoria caché para cursos y páginas en cliente
let coursesCache = {};
let coursesPageCache = {};
let cacheTimestamps = {};
let pageCacheTimestamps = {};
let inFlightCourses = {};
let inFlightCoursePages = {};
const CACHE_TTL_MS = 12 * 60 * 1000; // 12 minutos de tiempo de vida (TTL)

export function clearCoursesCache() {
  coursesCache = {};
  coursesPageCache = {};
  cacheTimestamps = {};
  pageCacheTimestamps = {};
  inFlightCourses = {};
  inFlightCoursePages = {};
}

function isCacheFresh(timestamp, now = Date.now()) {
  return Boolean(timestamp) && (now - timestamp < CACHE_TTL_MS);
}

function findReusableFullFirstPage(listCacheKey, now = Date.now()) {
  const prefix = `${listCacheKey}_`;
  for (const [pageKey, entry] of Object.entries(coursesPageCache)) {
    if (
      pageKey.startsWith(prefix) &&
      pageKey.endsWith('_first') &&
      entry &&
      entry.hasMore === false &&
      isCacheFresh(pageCacheTimestamps[pageKey], now)
    ) {
      return {
        courses: entry.courses,
        timestamp: pageCacheTimestamps[pageKey],
      };
    }
  }
  return null;
}

function derivePageFromFullList(fullList, pageSize) {
  const pageCourses = fullList.slice(0, pageSize);
  const hasMore = fullList.length > pageSize;
  const lastItem = pageCourses[pageCourses.length - 1];
  return {
    courses: pageCourses,
    nextCursor: hasMore && lastItem?.id ? lastItem.id : null,
    hasMore,
  };
}

export const defaultCourses = [];

export async function seedDefaultCoursesToFirestore() {
  return [];
}

/**
 * Uploads a course image file to Firebase Storage.
 * @param {File} file - Image file to upload
 * @param {Object} [deps]
 * @param {{ targetPath?: string, docId?: string, currentImage?: string | null, versionId?: string }} [uploadOptions]
 * @returns {Promise<{ url: string, path: string }>}
 */
export async function uploadCourseImage(file, deps = {}, uploadOptions = {}) {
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

  // Optimizar imagen antes de subir
  const optimizedFile = await compressFn(file);
  const timestamp = Date.now();
  const cleanFileName = (optimizedFile.name || file.name || 'course.jpg').replace(/[^a-zA-Z0-9.-]/g, '_');

  let storagePath = uploadOptions?.targetPath || deps?.targetPath || '';
  if (!storagePath) {
    if (uploadOptions?.docId) {
      storagePath = resolveNextVersionedImageTarget({
        currentImage: uploadOptions.currentImage ?? null,
        folder: 'courses',
        docId: uploadOptions.docId,
        versionId: uploadOptions.versionId,
        generateVersionId,
      }).path;
    } else {
      storagePath = `courses/${timestamp}_${cleanFileName}`;
    }
  }

  const storageRef = refFn(storageInstance, storagePath);

  try {
    const snapshot = await Promise.race([
      uploadBytesFn(storageRef, optimizedFile),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout de subida de imagen: el servidor tardó demasiado en responder')), 15000))
    ]);
    const downloadUrl = await getDownloadURLFn(snapshot.ref);

    return {
      url: downloadUrl,
      path: storagePath,
    };
  } catch (error) {
    console.error("Error subiendo imagen:", error);
    throw error;
  }
}

/**
 * Elimina una imagen de curso en Firebase Storage (ignora referencias externas).
 * @param {string} storagePathOrUrl
 * @param {Object} [deps]
 * @returns {Promise<{ deleted: boolean, warning?: string }>}
 */
export async function deleteCourseImage(storagePathOrUrl, deps = {}) {
  if (!isFirebaseStorageUrlOrPath(storagePathOrUrl, 'courses')) {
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
    const code = err?.code || '';
    if (code === 'storage/object-not-found') {
      return { deleted: false };
    }
    const warning = `No se pudo limpiar la imagen anterior en Storage: ${err?.message || 'error desconocido'}`;
    console.warn(warning);
    return { deleted: false, warning };
  }
}

/**
 * Obtiene una página de cursos desde Firestore usando cursores (`limit` + `startAfter`).
 * Propaga errores reales de Firestore sin ocultar fallos con `[]`.
 * @param {Object} [options]
 * @param {Object} [deps]
 * @returns {Promise<{ courses: Array<Object>, nextCursor: any, hasMore: boolean }>}
 */
export async function getCoursesPage(options = {}, deps = {}) {
  const {
    category = 'todos',
    publicOnly = true,
    pageSize = 24,
    cursor = null,
    forceRefresh = false,
  } = options;

  const {
    firestoreDb = db,
    collectionFn = collection,
    queryFn = query,
    whereFn = where,
    orderByFn = orderBy,
    startAfterFn = startAfter,
    limitFn = limit,
    documentIdFn = documentId,
    getDocsFn = getDocs,
  } = deps;

  const useCache = !deps.getDocsFn || deps.useCache === true;
  const listCacheKey = `${category}_${publicOnly}`;
  const cursorKey = cursor?.id || (typeof cursor === 'string' ? cursor : 'first');
  const cacheKey = `${listCacheKey}_${pageSize}_${cursorKey}`;
  const now = Date.now();

  if (useCache && !forceRefresh) {
    if (coursesPageCache[cacheKey] && isCacheFresh(pageCacheTimestamps[cacheKey], now)) {
      return coursesPageCache[cacheKey];
    }

    if (!cursor && coursesCache[listCacheKey] && isCacheFresh(cacheTimestamps[listCacheKey], now)) {
      const derived = derivePageFromFullList(coursesCache[listCacheKey], pageSize);
      coursesPageCache[cacheKey] = derived;
      pageCacheTimestamps[cacheKey] = cacheTimestamps[listCacheKey];
      return derived;
    }

    if (inFlightCoursePages[cacheKey]) {
      return inFlightCoursePages[cacheKey];
    }

    if (!cursor && inFlightCourses[listCacheKey]) {
      const fullList = await inFlightCourses[listCacheKey];
      const derived = derivePageFromFullList(fullList, pageSize);
      if (useCache) {
        coursesPageCache[cacheKey] = derived;
        pageCacheTimestamps[cacheKey] = Date.now();
      }
      return derived;
    }
  }

  const executeQuery = async () => {
    const coursesRef = collectionFn(firestoreDb, COURSES_COLLECTION);
    const constraints = [];

    if (publicOnly) {
      constraints.push(whereFn('status', '==', 'active'));
    }

    if (category && category !== 'todos') {
      constraints.push(whereFn('category', '==', category));
    }

    constraints.push(orderByFn(documentIdFn()));

    if (cursor) {
      constraints.push(startAfterFn(cursor));
    }

    constraints.push(limitFn(pageSize + 1));

    const q = queryFn(coursesRef, ...constraints);
    const querySnapshot = await getDocsFn(q);
    const rawDocs = querySnapshot.docs || [];

    const hasMore = rawDocs.length > pageSize;
    const pageDocs = hasMore ? rawDocs.slice(0, pageSize) : rawDocs;
    const courses = pageDocs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));
    const nextCursor = hasMore ? pageDocs[pageDocs.length - 1] : null;

    const result = { courses, nextCursor, hasMore };
    if (useCache) {
      const resolvedAt = Date.now();
      coursesPageCache[cacheKey] = result;
      pageCacheTimestamps[cacheKey] = resolvedAt;
      if (!cursor && !hasMore) {
        coursesCache[listCacheKey] = courses;
        cacheTimestamps[listCacheKey] = resolvedAt;
      }
    }

    return result;
  };

  if (!useCache) {
    return executeQuery();
  }

  const promise = executeQuery().finally(() => {
    if (inFlightCoursePages[cacheKey] === promise) {
      delete inFlightCoursePages[cacheKey];
    }
  });
  inFlightCoursePages[cacheKey] = promise;
  return promise;
}

/**
 * Obtiene todos los cursos desde Firestore, opcionalmente filtrados por categoría y/o vista pública.
 * Elimina el truncamiento silencioso de 24 cursos y propaga errores reales de consulta.
 * @param {string} [category] - Filtro de categoría
 * @param {boolean} [publicOnly] - Si es true, solo trae cursos activos
 * @param {Object} [deps]
 * @returns {Promise<Array<Object>>}
 */
export async function getCourses(category = 'todos', publicOnly = false, deps = {}) {
  const useCache = !deps.getDocsFn || deps.useCache === true;
  const cacheKey = `${category}_${publicOnly}`;
  const now = Date.now();

  if (useCache) {
    if (coursesCache[cacheKey] && isCacheFresh(cacheTimestamps[cacheKey], now)) {
      return coursesCache[cacheKey];
    }

    const reusablePage = findReusableFullFirstPage(cacheKey, now);
    if (reusablePage) {
      coursesCache[cacheKey] = reusablePage.courses;
      cacheTimestamps[cacheKey] = reusablePage.timestamp;
      return reusablePage.courses;
    }

    if (inFlightCourses[cacheKey]) {
      return inFlightCourses[cacheKey];
    }

    const matchingPageEntry = Object.entries(inFlightCoursePages).find(
      ([pageKey]) => pageKey.startsWith(`${cacheKey}_`) && pageKey.endsWith('_first')
    );
    if (matchingPageEntry) {
      const pageResult = await matchingPageEntry[1];
      if (pageResult && pageResult.hasMore === false) {
        return pageResult.courses;
      }
    }
  }

  const {
    firestoreDb = db,
    collectionFn = collection,
    queryFn = query,
    whereFn = where,
    getDocsFn = getDocs,
  } = deps;

  const executeQuery = async () => {
    const coursesRef = collectionFn(firestoreDb, COURSES_COLLECTION);
    const constraints = [];

    if (publicOnly) {
      constraints.push(whereFn('status', '==', 'active'));
    }

    if (category && category !== 'todos') {
      constraints.push(whereFn('category', '==', category));
    }

    const q = queryFn(coursesRef, ...constraints);
    const querySnapshot = await getDocsFn(q);

    const courses = [];
    querySnapshot.forEach((docSnap) => {
      courses.push({ id: docSnap.id, ...docSnap.data() });
    });

    if ((!category || category === 'todos') && typeof localStorage !== 'undefined') {
      localStorage.setItem('cecati_course_count', courses.length.toString());
    }

    if (useCache) {
      coursesCache[cacheKey] = courses;
      cacheTimestamps[cacheKey] = Date.now();
    }

    return courses;
  };

  if (!useCache) {
    return executeQuery();
  }

  const promise = executeQuery().finally(() => {
    if (inFlightCourses[cacheKey] === promise) {
      delete inFlightCourses[cacheKey];
    }
  });
  inFlightCourses[cacheKey] = promise;
  return promise;
}

/**
 * Obtiene el total de cursos desde la base de datos o caché.
 * @returns {Promise<number>}
 */
export async function getCourseCount() {
  const cachedCount = localStorage.getItem('cecati_course_count');

  try {
    const courses = await getCourses('todos', true);
    const total = courses.length;
    localStorage.setItem('cecati_course_count', total.toString());
    return total;
  } catch {
    if (cachedCount) {
      return parseInt(cachedCount, 10);
    }
    return 0;
  }
}

/**
 * Obtiene un curso específico por su ID.
 * @param {string} id 
 * @returns {Promise<Object|null>}
 */
export async function getCourseById(id) {
  try {
    const docRef = doc(db, COURSES_COLLECTION, id);
    const docSnap = await getDoc(docRef);

    if (docSnap.exists()) {
      return { id: docSnap.id, ...docSnap.data() };
    }
    return null;
  } catch (error) {
    console.error("Error al obtener curso:", error);
    return null;
  }
}

/**
 * Guarda (crea o actualiza) un curso en Firestore con reemplazo seguro de imagen en Storage.
 * Orden obligatorio:
 * 1) Subir nueva imagen (si aplica)
 * 2) Guardar en Firestore
 * 3) Solo después de confirmar Firestore, limpiar imagen anterior si pertenece a Storage.
 *
 * @param {Object} courseData
 * @param {File|null} [imageFile]
 * @param {Object} [deps]
 * @returns {Promise<Object>}
 */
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

export async function saveCourse(courseData, imageFile = null, deps = {}) {
  const {
    firestoreDb = db,
    docFn = doc,
    getDocFn = getDoc,
    setDocFn = setDoc,
    updateDocFn = updateDoc,
    collectionFn = collection,
    serverTimestampFn = serverTimestamp,
    uploadImageFn = (file, uploadOpts) => uploadCourseImage(file, deps, uploadOpts),
    deleteImageFn = (url) => deleteCourseImage(url, deps),
    generateVersionId,
  } = deps;

  const trimmedInputImage = typeof courseData.image === 'string' ? courseData.image.trim() : '';
  const validation = validateCourseSchema(
    { ...courseData, image: trimmedInputImage },
    { requireImage: !imageFile }
  );
  if (!validation.isValid) {
    throw new Error(validation.errors[0]);
  }

  const isEditing = Boolean(courseData.id);
  const newDocRef = isEditing ? null : docFn(collectionFn(firestoreDb, COURSES_COLLECTION));
  const targetDocId = isEditing ? courseData.id : newDocRef.id;

  const hasExplicitPreviousImage =
    typeof courseData.previousImage === 'string' && courseData.previousImage.trim().length > 0;

  let previousImageUrl = hasExplicitPreviousImage ? courseData.previousImage.trim() : '';
  if (isEditing && imageFile && !hasExplicitPreviousImage) {
    try {
      const existingSnap = await getDocFn(docFn(firestoreDb, COURSES_COLLECTION, courseData.id));
      if (existingSnap.exists()) {
        const existingData = existingSnap.data();
        previousImageUrl = existingData.image || existingData.imageUrl || existingData.storagePath || '';
      }
    } catch (readError) {
      throw new Error(
        `No se pudo verificar la imagen actual del curso antes de actualizar: ${readError?.message || 'error de lectura'}`,
        { cause: readError }
      );
    }
  }

  let uploadedResult = null;
  let imageUrl = trimmedInputImage;
  if (imageFile) {
    const target = resolveNextVersionedImageTarget({
      currentImage: isEditing ? previousImageUrl : null,
      folder: 'courses',
      docId: targetDocId,
      generateVersionId,
    });
    uploadedResult = await uploadImageFn(imageFile, {
      targetPath: target.path,
      docId: targetDocId,
      slot: target.slot,
      versionId: target.versionId,
    });
    imageUrl = uploadedResult.url;
  }

  if (!imageUrl || !isValidImageSrc(imageUrl)) {
    throw new Error('Debes proporcionar una imagen válida para el curso.');
  }

  const payload = {
    title: String(courseData.title).trim(),
    category: String(courseData.category || 'tecnologia').trim(),
    ...(courseData.specialtyId ? { specialtyId: String(courseData.specialtyId).trim() } : {}),
    shift: String(courseData.shift || 'Matutino').trim(),
    instructor: String(courseData.instructor || '').trim(),
    startDate: String(courseData.startDate || '').trim(),
    endDate: String(courseData.endDate || '').trim(),
    formattedPeriod: courseData.formattedPeriod || '',
    schedules: Array.isArray(courseData.schedules) ? courseData.schedules : [],
    schedule: courseData.schedule || '',
    requirements: courseData.requirements || '',
    price: courseData.price,
    image: imageUrl,
    profile: courseData.profile || '',
    syllabus: Array.isArray(courseData.syllabus) ? courseData.syllabus : [],
    payments: Array.isArray(courseData.payments) ? courseData.payments : [],
    status: courseData.status || 'active',
    updatedAt: serverTimestampFn(),
  };

  let savedResult;
  try {
    if (isEditing) {
      const docRef = docFn(firestoreDb, COURSES_COLLECTION, courseData.id);
      await updateDocFn(docRef, payload);
      savedResult = { id: courseData.id, ...payload };
    } else {
      payload.createdAt = serverTimestampFn();
      await setDocFn(newDocRef, payload);
      savedResult = { id: newDocRef.id, ...payload };
    }
    clearCoursesCache();
  } catch (error) {
    // Solo intentar limpiar la nueva imagen ante un rechazo inequívoco de Firestore antes de persistir.
    // Ante errores ambiguos (red/timeout/desconocidos), conservar la nueva carga para no romper una
    // escritura que pudo confirmarse en servidor; jamás eliminar la imagen anterior.
    if (uploadedResult?.path) {
      if (isDefiniteFirestoreWriteRejection(error)) {
        await deleteImageFn(uploadedResult.path).catch(() => {});
      } else {
        console.warn(
          `[coursesService] Error ambiguo al guardar en Firestore; se conserva la nueva imagen potencialmente huérfana: ${uploadedResult.path}`
        );
      }
    }
    console.error("Error al guardar curso en Firestore:", error);
    throw error;
  }

  // En esta fase (7.2.3.4) no se elimina la imagen anterior tras una actualización exitosa;
  // la limpieza de versiones antiguas se diseñará por separado.
  return savedResult;
}

/**
 * Actualiza explícitamente el estado operativo de un curso ('active' | 'inactive').
 * @param {string} id
 * @param {'active' | 'inactive'} nextStatus
 * @param {Object} [deps]
 */
export async function updateCourseStatus(id, nextStatus, deps = {}) {
  if (!id || typeof id !== 'string') {
    throw new Error('Se requiere el identificador del curso.');
  }
  if (!TOGGLEABLE_COURSE_STATUSES.includes(nextStatus)) {
    throw new Error("Estado inválido: solo se permite alternar entre 'active' e 'inactive'.");
  }

  const {
    firestoreDb = db,
    docFn = doc,
    updateDocFn = updateDoc,
    serverTimestampFn = serverTimestamp,
  } = deps;

  const docRef = docFn(firestoreDb, COURSES_COLLECTION, id);
  await updateDocFn(docRef, {
    status: nextStatus,
    updatedAt: serverTimestampFn(),
  });
  clearCoursesCache();
  return { id, status: nextStatus };
}

/**
 * Elimina un curso de Firestore y posteriormente intenta limpiar su imagen en Storage.
 * @param {string} id
 * @param {string} [imageUrl]
 * @param {Object} [deps]
 */
export async function deleteCourse(id, imageUrl = null, deps = {}) {
  const {
    firestoreDb = db,
    docFn = doc,
    getDocFn = getDoc,
    deleteDocFn = deleteDoc,
    deleteImageFn = (url) => deleteCourseImage(url, deps),
  } = deps;

  try {
    const docRef = docFn(firestoreDb, COURSES_COLLECTION, id);
    let urlToDelete = imageUrl;

    if (!urlToDelete) {
      const docSnap = await getDocFn(docRef);
      if (docSnap.exists()) {
        const data = docSnap.data();
        urlToDelete = data.image || data.imageUrl || data.storagePath || '';
      }
    }

    await deleteDocFn(docRef);
    clearCoursesCache();

    let storageCleanupWarning;
    if (isFirebaseStorageUrlOrPath(urlToDelete, 'courses')) {
      const cleanup = await deleteImageFn(urlToDelete);
      if (cleanup?.warning) {
        storageCleanupWarning = cleanup.warning;
      }
    }

    return storageCleanupWarning ? { ok: true, storageCleanupWarning } : true;
  } catch (error) {
    console.error("Error al eliminar curso de Firestore:", error);
    throw error;
  }
}
