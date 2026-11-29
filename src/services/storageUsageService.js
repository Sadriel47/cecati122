import { getCourses } from './coursesService.js';
import { getAllPostsAdmin } from './postsService.js';
import { getPreRegistrations } from './registrationService.js';
import { getAllTestimonialsAdmin } from './testimonialsService.js';
import { env } from '../config/env.js';

/**
 * Formatea bytes a unidades legibles (B, KB, MB, GB).
 */
export function formatBytes(bytes, decimals = 2) {
  if (!bytes || bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

/**
 * Estima el tamaño aproximado en bytes de un objeto JSON en Firestore.
 */
function estimateObjectSize(obj) {
  try {
    const str = JSON.stringify(obj);
    return new Blob([str]).size + 32; // +32 bytes overhead estimado por documento
  } catch {
    return 512;
  }
}

/**
 * Determina si una referencia de imagen apunta a Firebase Storage (producción o emulador)
 * o a una ruta relativa interna del bucket de Storage.
 */
export function isFirebaseStorageMedia(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:') || trimmed.startsWith('/')) return false;

  if (
    trimmed.includes('firebasestorage.googleapis.com') ||
    trimmed.includes('storage.googleapis.com') ||
    trimmed.includes('firebasestorage.app') ||
    trimmed.includes('/v0/b/')
  ) {
    return true;
  }

  return /^(courses|posts|testimonials|site)\//i.test(trimmed);
}

const FIRESTORE_LIMIT_BYTES = 1024 * 1024 * 1024; // 1 GiB (Referencia Spark)
const STORAGE_LIMIT_BYTES = 5 * 1024 * 1024 * 1024; // 5 GiB (Referencia Spark)
const ESTIMATED_BYTES_PER_IMAGE = 850 * 1024; // Heurística local aproximada (~850 KB/imagen)

const COLLECTION_KEYS = ['courses', 'posts', 'registrations', 'testimonials'];

/**
 * Calcula una estimación local de uso de Firestore y Storage a partir de colecciones ya cargadas,
 * sin ejecutar lecturas adicionales a Firestore.
 */
export function calculateStorageUsageFromData(
  collections = {},
  { isEmulator = Boolean(env?.useEmulators), collectionStates = null } = {}
) {
  const missingCollections = COLLECTION_KEYS.filter(
    (key) => !Array.isArray(collections?.[key])
  );
  const loadingCollections = COLLECTION_KEYS.filter(
    (key) => collectionStates?.[key]?.loading === true
  );
  const errorCollections = COLLECTION_KEYS.filter(
    (key) => Boolean(collectionStates?.[key]?.error)
  );

  const isLoading = loadingCollections.length > 0;
  const hasErrors = errorCollections.length > 0;
  const isPartial = missingCollections.length > 0 || isLoading || hasErrors;
  const isComplete = !isPartial;

  const safeCourses = Array.isArray(collections?.courses) ? collections.courses : [];
  const safePosts = Array.isArray(collections?.posts) ? collections.posts : [];
  const safeRegistrations = Array.isArray(collections?.registrations) ? collections.registrations : [];
  const safeTestimonials = Array.isArray(collections?.testimonials) ? collections.testimonials : [];

  let firestoreBytes = 0;
  let uploadedImagesCount = 0;

  safeCourses.forEach((c) => {
    firestoreBytes += estimateObjectSize(c);
    if (isFirebaseStorageMedia(c?.image)) uploadedImagesCount += 1;
  });

  safePosts.forEach((p) => {
    firestoreBytes += estimateObjectSize(p);
    // featuredImage es el campo principal de portada; image se mantiene por compatibilidad sin doble conteo.
    const postMediaRef = isFirebaseStorageMedia(p?.featuredImage)
      ? p.featuredImage.trim()
      : (isFirebaseStorageMedia(p?.image) ? p.image.trim() : null);
    if (postMediaRef) uploadedImagesCount += 1;
  });

  safeRegistrations.forEach((r) => {
    firestoreBytes += estimateObjectSize(r);
  });

  safeTestimonials.forEach((t) => {
    firestoreBytes += estimateObjectSize(t);
    if (isFirebaseStorageMedia(t?.avatar)) uploadedImagesCount += 1;
  });

  const estimatedStorageBytes = uploadedImagesCount * ESTIMATED_BYTES_PER_IMAGE;

  return {
    isEstimate: true,
    isPartial,
    isComplete,
    isLoading,
    hasErrors,
    missingCollections,
    loadingCollections,
    errorCollections,
    estimateMethod: 'local_heuristic',
    environment: isEmulator ? 'emulator' : 'production',
    environmentLabel: isEmulator ? 'Emulador Local' : 'Firebase Producción',
    firestore: {
      bytes: firestoreBytes,
      formatted: formatBytes(firestoreBytes),
      limitBytes: FIRESTORE_LIMIT_BYTES,
      limitFormatted: '1 GB',
      usedPercentage: ((firestoreBytes / FIRESTORE_LIMIT_BYTES) * 100).toFixed(4),
      remainingFormatted: formatBytes(Math.max(0, FIRESTORE_LIMIT_BYTES - firestoreBytes)),
      isEstimate: true,
      counts: {
        courses: safeCourses.length,
        posts: safePosts.length,
        registrations: safeRegistrations.length,
        testimonials: safeTestimonials.length,
        totalDocs:
          safeCourses.length +
          safePosts.length +
          safeRegistrations.length +
          safeTestimonials.length,
      },
    },
    storage: {
      bytes: estimatedStorageBytes,
      formatted: formatBytes(estimatedStorageBytes),
      limitBytes: STORAGE_LIMIT_BYTES,
      limitFormatted: '5 GB',
      usedPercentage: ((estimatedStorageBytes / STORAGE_LIMIT_BYTES) * 100).toFixed(4),
      remainingFormatted: formatBytes(Math.max(0, STORAGE_LIMIT_BYTES - estimatedStorageBytes)),
      imageCount: uploadedImagesCount,
      estimatedBytesPerImage: ESTIMATED_BYTES_PER_IMAGE,
      isEstimate: true,
    },
    plan: {
      name: 'Spark Plan (Gratuito)',
      dailyReads: 'No disponible (ref. 50,000 / día)',
      dailyWrites: 'No disponible (ref. 20,000 / día)',
      dailyDownloads: 'No disponible (ref. 1 GB / día)',
      telemetryAvailable: false,
    },
  };
}

/**
 * Calcula estadísticas de almacenamiento.
 * Reutiliza colecciones precargadas si están completas; solo consulta las faltantes si se invoca de forma aislada.
 */
export async function calculateStorageUsage(preloaded = {}) {
  try {
    const hasCourses = Array.isArray(preloaded?.courses);
    const hasPosts = Array.isArray(preloaded?.posts);
    const hasRegistrations = Array.isArray(preloaded?.registrations);
    const hasTestimonials = Array.isArray(preloaded?.testimonials);

    if (hasCourses && hasPosts && hasRegistrations && hasTestimonials) {
      return calculateStorageUsageFromData(preloaded);
    }

    const [courses, posts, registrations, testimonials] = await Promise.all([
      hasCourses ? Promise.resolve(preloaded.courses) : getCourses('todos').catch(() => []),
      hasPosts ? Promise.resolve(preloaded.posts) : getAllPostsAdmin().catch(() => []),
      hasRegistrations ? Promise.resolve(preloaded.registrations) : getPreRegistrations().catch(() => []),
      hasTestimonials ? Promise.resolve(preloaded.testimonials) : getAllTestimonialsAdmin().catch(() => []),
    ]);

    return calculateStorageUsageFromData({ courses, posts, registrations, testimonials });
  } catch (error) {
    console.error('Error calculando cuotas de Firebase:', error);
    return null;
  }
}
