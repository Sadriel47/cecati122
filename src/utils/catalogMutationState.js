import { normalizeSavedEntityForState, applyDeletedEntityFromList } from './adminMutationState.js';
import { sortCatalogItems } from './catalogUtils.js';

/**
 * Inserta o actualiza una categoría o especialidad confirmada en Firestore
 * manteniendo inmutabilidad, orden determinista y sin duplicados.
 */
export function applySavedCatalogItem(prevList = [], saved, existing = null) {
  const safeList = Array.isArray(prevList) ? prevList : [];
  if (!saved || !saved.id) return safeList;

  const merged = existing ? { ...existing, ...saved } : saved;
  const normalized = normalizeSavedEntityForState(merged, existing);
  const exists = safeList.some((item) => item?.id === normalized.id);

  const next = exists
    ? safeList.map((item) => (item?.id === normalized.id ? { ...item, ...normalized } : item))
    : [...safeList, normalized];

  return sortCatalogItems(next);
}

/**
 * Actualiza el estado `active` de una categoría o especialidad tras confirmarse en Firestore.
 */
export function applyCatalogStatusToggle(prevList = [], id, nextActive) {
  const safeList = Array.isArray(prevList) ? prevList : [];
  const nowIso = new Date().toISOString();
  return safeList.map((item) =>
    item?.id === id ? { ...item, active: Boolean(nextActive), updatedAt: nowIso } : item
  );
}

/**
 * Actualiza `categoryId` de una especialidad reasignada tras confirmarse en Firestore.
 */
export function applySpecialtyCategoryReassignment(prevList = [], id, nextCategoryId) {
  const safeList = Array.isArray(prevList) ? prevList : [];
  const nowIso = new Date().toISOString();
  return safeList.map((item) =>
    item?.id === id ? { ...item, categoryId: nextCategoryId, updatedAt: nowIso } : item
  );
}

/**
 * Elimina localmente una categoría o especialidad tras confirmarse su borrado en Firestore.
 */
export function applyDeletedCatalogItem(prevList = [], id) {
  return applyDeletedEntityFromList(prevList, id);
}
