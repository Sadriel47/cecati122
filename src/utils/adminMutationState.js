function isTimestampSentinel(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof value.toDate !== 'function' &&
    typeof value.seconds !== 'number'
  );
}

/**
 * Normaliza una entidad devuelta por un servicio Firebase tras guardar,
 * reemplazando centinelas `serverTimestamp()` por ISO string para uso seguro en UI.
 */
export function normalizeSavedEntityForState(saved, existing = null) {
  if (!saved || typeof saved !== 'object') return saved;
  const nowIso = new Date().toISOString();
  const normalized = { ...saved };

  delete normalized.storageCleanupWarning;
  delete normalized.previousImage;
  delete normalized.previousAvatar;

  if (existing?.createdAt && (!normalized.createdAt || isTimestampSentinel(normalized.createdAt))) {
    normalized.createdAt = existing.createdAt;
  } else if (isTimestampSentinel(normalized.createdAt)) {
    normalized.createdAt = nowIso;
  }

  if (isTimestampSentinel(normalized.updatedAt)) {
    normalized.updatedAt = nowIso;
  }

  return normalized;
}

/**
 * Inserta o actualiza un elemento en la lista local después de confirmarse la escritura en Firestore.
 */
export function applySavedEntityToList(prevList = [], saved, existing = null) {
  const safeList = Array.isArray(prevList) ? prevList : [];
  if (!saved || !saved.id) return safeList;

  const normalized = normalizeSavedEntityForState(saved, existing);
  const exists = safeList.some((item) => item?.id === normalized.id);

  if (exists) {
    return safeList.map((item) => (item?.id === normalized.id ? { ...item, ...normalized } : item));
  }

  return [normalized, ...safeList];
}

/**
 * Actualiza el estado (`status`) de un elemento confirmado en Firestore sin reconsultar la colección.
 */
export function applyToggledStatusToList(prevList = [], id, nextStatus) {
  const safeList = Array.isArray(prevList) ? prevList : [];
  const nowIso = new Date().toISOString();
  return safeList.map((item) =>
    item?.id === id ? { ...item, status: nextStatus, updatedAt: nowIso } : item
  );
}

/**
 * Elimina un elemento de la lista local tras confirmarse su borrado en Firestore.
 */
export function applyDeletedEntityFromList(prevList = [], id) {
  const safeList = Array.isArray(prevList) ? prevList : [];
  return safeList.filter((item) => item?.id !== id);
}

/**
 * Convierte fechas de publicación/creación a milisegundos de forma segura.
 * Fechas ausentes o inválidas retornan Number.NEGATIVE_INFINITY para orden determinista al final.
 */
export function toSortableTimestampMs(value) {
  if (value === null || value === undefined || value === '') {
    return Number.NEGATIVE_INFINITY;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
  }
  if (typeof value === 'object') {
    if (typeof value.toDate === 'function') {
      const ms = value.toDate().getTime();
      return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
    }
    if (typeof value.seconds === 'number') {
      return value.seconds * 1000;
    }
    return Number.NEGATIVE_INFINITY;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return Number.NEGATIVE_INFINITY;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
  }
  return Number.NEGATIVE_INFINITY;
}

/**
 * Ordena noticias respetando `pinned` primero y luego `publishedAt` (o `createdAt`) descendente,
 * equivalente al orden de `getAllPostsAdmin`.
 */
export function sortPostsByPublishedAtDesc(posts = []) {
  const safePosts = Array.isArray(posts) ? [...posts] : [];
  safePosts.sort((a, b) => {
    if (a?.pinned && !b?.pinned) return -1;
    if (!a?.pinned && b?.pinned) return 1;
    const bMs = toSortableTimestampMs(b?.publishedAt || b?.createdAt);
    const aMs = toSortableTimestampMs(a?.publishedAt || a?.createdAt);
    if (bMs === aMs) return 0;
    return bMs - aMs;
  });
  return safePosts;
}

/**
 * Inserta o actualiza una noticia en la lista local tras confirmar escritura
 * y mantiene el orden descendente por `publishedAt`.
 */
export function applySavedPostToList(prevPosts = [], savedPost, existingPost = null) {
  const updated = applySavedEntityToList(prevPosts, savedPost, existingPost);
  return sortPostsByPublishedAtDesc(updated);
}
