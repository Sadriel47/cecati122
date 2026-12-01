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
  limit,
  serverTimestamp 
} from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { getFirebaseStorageContext } from '../firebase/storage.js';
import { compressImage } from '../utils/imageCompressor.js';
import { isFirebaseStorageUrlOrPath, resolveNextVersionedImageTarget } from '../utils/storageUtils.js';
import { validateCourseImageFile } from '../utils/imageUtils.js';

const POSTS_COLLECTION = 'posts';

let postsCache = {};
let postsCacheTimestamps = {};
let inFlightPosts = {};
let inFlightPostLookups = {};
const CACHE_TTL_MS = 12 * 60 * 1000;
const ADMIN_CACHE_TTL_MS = 5 * 60 * 1000;

let adminPostsCache = null;
let adminPostsTimestamp = 0;
let inFlightAdminPosts = null;
let adminPostsEpoch = 0;

export function clearAdminPostsCache() {
  adminPostsCache = null;
  adminPostsTimestamp = 0;
  inFlightAdminPosts = null;
  adminPostsEpoch += 1;
}

export function clearPostsCache() {
  postsCache = {};
  postsCacheTimestamps = {};
  inFlightPosts = {};
  inFlightPostLookups = {};
  clearAdminPostsCache();
}

function isPostsCacheFresh(cacheKey, now = Date.now()) {
  return Boolean(postsCache[cacheKey] && postsCacheTimestamps[cacheKey] && (now - postsCacheTimestamps[cacheKey] < CACHE_TTL_MS));
}

function findPublishedPostInCache(idOrSlug, now = Date.now()) {
  if (!idOrSlug) return null;
  const target = String(idOrSlug);
  const candidateKeys = ['public_todas', ...Object.keys(postsCache).filter((k) => k !== 'public_todas' && k.startsWith('public_'))];

  for (const key of candidateKeys) {
    if (!isPostsCacheFresh(key, now)) continue;
    const match = postsCache[key].find(
      (post) => post && post.status === 'published' && (String(post.id) === target || String(post.slug) === target)
    );
    if (match) {
      return match;
    }
  }
  return null;
}

export function slugifyPostTitle(title = '') {
  const normalized = String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || `noticia-${Date.now()}`;
}

export async function ensureUniquePostSlug(rawSlug, excludeId = null, { rejectOnDuplicate = false } = {}, deps = {}) {
  const {
    firestoreDb = db,
    collectionFn = collection,
    queryFn = query,
    whereFn = where,
    getDocsFn = getDocs,
  } = deps;

  const baseSlug = slugifyPostTitle(rawSlug);
  const postsRef = collectionFn(firestoreDb, POSTS_COLLECTION);

  const isTaken = async (candidate) => {
    const q = queryFn(postsRef, whereFn('slug', '==', candidate));
    const snap = await getDocsFn(q);
    return snap.docs.some((d) => d.id !== excludeId);
  };

  if (!(await isTaken(baseSlug))) {
    return baseSlug;
  }

  if (rejectOnDuplicate) {
    throw new Error(`El slug "${baseSlug}" ya está en uso por otra noticia.`);
  }

  for (let i = 2; i <= 50; i += 1) {
    const candidate = `${baseSlug}-${i}`;
    if (!(await isTaken(candidate))) {
      return candidate;
    }
  }
  return `${baseSlug}-${Date.now()}`;
}

export const defaultPosts = [];

export async function seedDefaultPostsToFirestore() {
  return [];
}

/**
 * Sube una imagen de portada para noticia a Firebase Storage tras validar tipo y tamaño.
 */
export async function uploadPostImage(file, deps = {}, uploadOptions = {}) {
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
  const cleanFileName = (optimizedFile.name || file.name || 'post.jpg').replace(/[^a-zA-Z0-9.-]/g, '_');

  let storagePath = uploadOptions?.targetPath || deps?.targetPath || '';
  if (!storagePath) {
    if (uploadOptions?.docId) {
      storagePath = resolveNextVersionedImageTarget({
        currentImage: uploadOptions.currentImage ?? null,
        folder: 'posts',
        docId: uploadOptions.docId,
        versionId: uploadOptions.versionId,
        generateVersionId,
      }).path;
    } else {
      storagePath = `posts/${timestamp}_${cleanFileName}`;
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
 * Elimina una imagen de noticia de Firebase Storage (ignora URLs externas).
 */
export async function deletePostImage(storagePathOrUrl, deps = {}) {
  if (!isFirebaseStorageUrlOrPath(storagePathOrUrl, 'posts')) {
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
    const warning = `No se pudo limpiar la imagen de la noticia en Storage: ${err?.message || 'error desconocido'}`;
    console.warn(warning);
    return { deleted: false, warning };
  }
}

/**
 * Obtiene todas las noticias publicadas para la vista pública (con caché TTL).
 * Propaga errores de Firestore en lugar de devolver [].
 */
export async function getPosts(category = 'todas', deps = {}) {
  const cat = (category || 'todas').trim().toLowerCase();
  const cacheKey = `public_${cat}`;
  const useCache = !deps.getDocsFn || deps.useCache === true;
  const now = Date.now();

  if (useCache && isPostsCacheFresh(cacheKey, now)) {
    return postsCache[cacheKey];
  }

  if (useCache && inFlightPosts[cacheKey]) {
    return inFlightPosts[cacheKey];
  }

  const {
    firestoreDb = db,
    collectionFn = collection,
    queryFn = query,
    whereFn = where,
    getDocsFn = getDocs,
  } = deps;

  const executeQuery = async () => {
    const postsRef = collectionFn(firestoreDb, POSTS_COLLECTION);
    const q = queryFn(postsRef, whereFn('status', '==', 'published'));
    const querySnapshot = await getDocsFn(q);
    const posts = [];

    querySnapshot.forEach((snap) => {
      const data = snap.data();
      if (!cat || cat === 'todas' || cat === 'todos' || (data.category && data.category.toLowerCase() === cat)) {
        posts.push({ id: snap.id, ...data });
      }
    });

    posts.sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      const dateA = a.publishedAt || (a.createdAt?.toDate ? a.createdAt.toDate() : a.createdAt) || 0;
      const dateB = b.publishedAt || (b.createdAt?.toDate ? b.createdAt.toDate() : b.createdAt) || 0;
      return new Date(dateB) - new Date(dateA);
    });

    if (useCache) {
      postsCache[cacheKey] = posts;
      postsCacheTimestamps[cacheKey] = Date.now();
    }

    return posts;
  };

  if (!useCache) {
    return executeQuery();
  }

  const promise = executeQuery().finally(() => {
    if (inFlightPosts[cacheKey] === promise) {
      delete inFlightPosts[cacheKey];
    }
  });
  inFlightPosts[cacheKey] = promise;
  return promise;
}

/**
 * Obtiene todas las noticias para el panel de administración.
 * Propaga errores de Firestore en lugar de devolver [].
 */
export async function getAllPostsAdmin(deps = {}) {
  const {
    forceRefresh = false,
    firestoreDb = db,
    collectionFn = collection,
    getDocsFn = getDocs,
  } = deps;

  const useCache = !deps.getDocsFn || deps.useCache === true;
  const now = Date.now();

  if (useCache && !forceRefresh) {
    if (adminPostsCache && adminPostsTimestamp && (now - adminPostsTimestamp < ADMIN_CACHE_TTL_MS)) {
      return adminPostsCache;
    }
    if (inFlightAdminPosts) {
      return inFlightAdminPosts;
    }
  }

  if (useCache && forceRefresh) {
    adminPostsEpoch += 1;
    adminPostsCache = null;
    adminPostsTimestamp = 0;
  }

  const requestEpoch = adminPostsEpoch;

  const executeQuery = async () => {
    const postsRef = collectionFn(firestoreDb, POSTS_COLLECTION);
    const querySnapshot = await getDocsFn(postsRef);
    const posts = [];
    querySnapshot.forEach((snap) => {
      posts.push({ id: snap.id, ...snap.data() });
    });

    posts.sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      return new Date(b.publishedAt || b.createdAt) - new Date(a.publishedAt || a.createdAt);
    });

    if (useCache && requestEpoch === adminPostsEpoch) {
      adminPostsCache = posts;
      adminPostsTimestamp = Date.now();
    }

    return posts;
  };

  if (!useCache) {
    return executeQuery();
  }

  const promise = executeQuery().finally(() => {
    if (inFlightAdminPosts === promise) {
      inFlightAdminPosts = null;
    }
  });
  inFlightAdminPosts = promise;
  return promise;
}

/**
 * Obtiene una noticia por ID o por Slug.
 * Cuando `includeDrafts === false`, consulta primero la caché pública vigente y deduplica solicitudes simultáneas.
 */
export async function getPostByIdOrSlug(idOrSlug, { includeDrafts = false } = {}, deps = {}) {
  if (!idOrSlug) return null;

  const useCache = (!deps.getDocsFn && !deps.getDocFn) || deps.useCache === true;
  const now = Date.now();

  if (useCache && !includeDrafts) {
    const cached = findPublishedPostInCache(idOrSlug, now);
    if (cached) {
      return cached;
    }
  }

  const lookupKey = `${String(idOrSlug)}_${Boolean(includeDrafts)}`;
  if (useCache && inFlightPostLookups[lookupKey]) {
    return inFlightPostLookups[lookupKey];
  }

  const {
    firestoreDb = db,
    docFn = doc,
    getDocFn = getDoc,
    collectionFn = collection,
    queryFn = query,
    whereFn = where,
    limitFn = limit,
    getDocsFn = getDocs,
  } = deps;

  const executeLookup = async () => {
    try {
      if (firestoreDb) {
        if (useCache && !includeDrafts && inFlightPosts.public_todas) {
          try {
            await inFlightPosts.public_todas;
            const resolvedFromInFlight = findPublishedPostInCache(idOrSlug, Date.now());
            if (resolvedFromInFlight) {
              return resolvedFromInFlight;
            }
          } catch {
            // Si falla la carga general, continuar con búsqueda individual en Firestore
          }
        }

        const docRef = docFn(firestoreDb, POSTS_COLLECTION, idOrSlug);
        try {
          const docSnap = await getDocFn(docRef);
          if (docSnap.exists()) {
            const data = docSnap.data();
            if (includeDrafts || data.status === 'published') {
              return { id: docSnap.id, ...data };
            }
            return null;
          }
        } catch (err) {
          const isPermissionDenied = err?.code === 'permission-denied' || /permission-denied/i.test(String(err?.message || ''));
          if (!isPermissionDenied) {
            throw err;
          }
          // Si getDoc fue denegado (doc inexistente o borrador consultado por ID), continuar únicamente con slugQuery filtrada por published
        }

        const postsRef = collectionFn(firestoreDb, POSTS_COLLECTION);
        const slugQuery = includeDrafts
          ? queryFn(postsRef, whereFn('slug', '==', idOrSlug), limitFn(1))
          : queryFn(postsRef, whereFn('status', '==', 'published'), whereFn('slug', '==', idOrSlug), limitFn(1));
        const querySnapshot = await getDocsFn(slugQuery);

        if (!querySnapshot.empty) {
          const snap = querySnapshot.docs[0];
          return { id: snap.id, ...snap.data() };
        }
      }

      return null;
    } catch (error) {
      console.error("Error al obtener noticia:", error);
      throw error;
    }
  };

  if (!useCache) {
    return executeLookup();
  }

  const promise = executeLookup().finally(() => {
    if (inFlightPostLookups[lookupKey] === promise) {
      delete inFlightPostLookups[lookupKey];
    }
  });
  inFlightPostLookups[lookupKey] = promise;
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
 * Guarda (crea o actualiza) una noticia en Firestore preservando slug existente
 * y usando rutas versionadas A/B sin sobrescribir ni borrar imágenes previas.
 */
export async function savePost(postData, imageFile = null, deps = {}) {
  const {
    firestoreDb = db,
    docFn = doc,
    getDocFn = getDoc,
    setDocFn = setDoc,
    updateDocFn = updateDoc,
    collectionFn = collection,
    serverTimestampFn = serverTimestamp,
    uploadImageFn = (file, uploadOpts) => uploadPostImage(file, deps, uploadOpts),
    deleteImageFn = (url) => deletePostImage(url, deps),
    generateVersionId,
  } = deps;

  const title = String(postData.title || '').trim();
  if (!title) {
    throw new Error('El título de la noticia es obligatorio.');
  }

  const isEditing = Boolean(postData.id);
  const newDocRef = isEditing ? null : docFn(collectionFn(firestoreDb, POSTS_COLLECTION));
  const targetDocId = isEditing ? postData.id : newDocRef.id;

  let existingData = null;
  if (isEditing) {
    try {
      const existingSnap = await getDocFn(docFn(firestoreDb, POSTS_COLLECTION, postData.id));
      if (existingSnap.exists()) {
        existingData = existingSnap.data();
      }
    } catch (readError) {
      throw new Error(
        `No se pudo verificar la noticia actual antes de actualizar: ${readError?.message || 'error de lectura'}`,
        { cause: readError }
      );
    }
  }

  const hasExplicitPreviousImage =
    typeof postData.previousImage === 'string' && postData.previousImage.trim().length > 0;
  const previousImageUrl = hasExplicitPreviousImage
    ? postData.previousImage.trim()
    : (existingData?.featuredImage || existingData?.imageUrl || existingData?.storagePath || '');

  // Resolver slug: conservar existente al editar título; validar unicidad si es nuevo o editado explícitamente
  let resolvedSlug;
  const requestedSlug = typeof postData.slug === 'string' ? postData.slug.trim() : '';
  if (isEditing && existingData?.slug) {
    if (!requestedSlug || requestedSlug === existingData.slug) {
      resolvedSlug = existingData.slug;
    } else {
      resolvedSlug = await ensureUniquePostSlug(requestedSlug, postData.id, { rejectOnDuplicate: true }, deps);
    }
  } else if (requestedSlug) {
    resolvedSlug = await ensureUniquePostSlug(requestedSlug, postData.id || null, { rejectOnDuplicate: true }, deps);
  } else {
    resolvedSlug = await ensureUniquePostSlug(title, postData.id || null, { rejectOnDuplicate: false }, deps);
  }

  let uploadedResult = null;
  let imageUrl = typeof postData.featuredImage === 'string' ? postData.featuredImage.trim() : '';
  if (imageFile) {
    const target = resolveNextVersionedImageTarget({
      currentImage: isEditing ? previousImageUrl : null,
      folder: 'posts',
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

  const payload = {
    title,
    slug: resolvedSlug,
    excerpt: postData.excerpt || '',
    content: postData.content || '',
    category: postData.category || 'Noticias Generales',
    featuredImage: imageUrl,
    author: postData.author || 'Dirección CECATI 122',
    status: postData.status || 'published',
    pinned: !!postData.pinned,
    publishedAt: postData.publishedAt || new Date().toISOString().split('T')[0],
    tags: postData.tags || [],
    updatedAt: serverTimestampFn(),
  };

  let savedResult;
  try {
    if (isEditing) {
      const docRef = docFn(firestoreDb, POSTS_COLLECTION, postData.id);
      await updateDocFn(docRef, payload);
      savedResult = { id: postData.id, ...payload };
    } else {
      payload.createdAt = serverTimestampFn();
      await setDocFn(newDocRef, payload);
      savedResult = { id: newDocRef.id, ...payload };
    }
    clearPostsCache();
  } catch (error) {
    // Solo intentar limpiar la nueva imagen ante un rechazo inequívoco de Firestore antes de persistir.
    // Ante errores ambiguos, conservar la nueva carga para no romper una escritura confirmada en servidor.
    if (uploadedResult?.path) {
      if (isDefiniteFirestoreWriteRejection(error)) {
        await deleteImageFn(uploadedResult.path).catch(() => {});
      } else {
        console.warn(
          `[postsService] Error ambiguo al guardar en Firestore; se conserva la nueva imagen potencialmente huérfana: ${uploadedResult.path}`
        );
      }
    }
    console.error("Error al guardar noticia en Firestore:", error);
    throw error;
  }

  // En esta fase (7.2.3.5.2) no se elimina la imagen anterior tras una actualización exitosa.
  return savedResult;
}

/**
 * Elimina una noticia de Firestore y posteriormente limpia su imagen en Storage.
 */
export async function deletePost(id, imageUrl = null, deps = {}) {
  const {
    firestoreDb = db,
    docFn = doc,
    getDocFn = getDoc,
    deleteDocFn = deleteDoc,
    deleteImageFn = (url) => deletePostImage(url, deps),
  } = deps;

  try {
    const docRef = docFn(firestoreDb, POSTS_COLLECTION, id);
    let urlToDelete = imageUrl;

    if (!urlToDelete) {
      const docSnap = await getDocFn(docRef);
      if (docSnap.exists()) {
        const data = docSnap.data();
        urlToDelete = data.featuredImage || data.imageUrl || data.storagePath || '';
      }
    }

    await deleteDocFn(docRef);
    clearPostsCache();

    let storageCleanupWarning;
    if (isFirebaseStorageUrlOrPath(urlToDelete, 'posts')) {
      const cleanup = await deleteImageFn(urlToDelete);
      if (cleanup?.warning) {
        storageCleanupWarning = cleanup.warning;
      }
    }

    return storageCleanupWarning ? { ok: true, storageCleanupWarning } : true;
  } catch (error) {
    console.error("Error al eliminar noticia de Firestore:", error);
    throw error;
  }
}

export const deleteNews = deletePost;

/**
 * Cambia el estado (published / draft) de una noticia
 */
export async function togglePostStatus(id, currentStatus, deps = {}) {
  const {
    firestoreDb = db,
    docFn = doc,
    updateDocFn = updateDoc,
    serverTimestampFn = serverTimestamp,
  } = deps;

  try {
    const newStatus = currentStatus === 'published' ? 'draft' : 'published';
    const docRef = docFn(firestoreDb, POSTS_COLLECTION, id);
    await updateDocFn(docRef, { status: newStatus, updatedAt: serverTimestampFn() });
    clearPostsCache();
    return newStatus;
  } catch (error) {
    console.error("Error al cambiar estado de noticia:", error);
    throw error;
  }
}
