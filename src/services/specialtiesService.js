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
  limit,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { getLocalCatalogAdapter } from './catalogLocalAdapter.js';
import { normalizeText } from '../utils/searchUtils.js';
import {
  validateSpecialtyData,
  validateReorderIds,
  sortCatalogItems,
  getLegacyKeysForSpecialty,
  getAmbiguousLegacyKeysForCategory,
} from '../utils/catalogUtils.js';

const SPECIALTIES_COLLECTION = 'specialties';
const CATEGORIES_COLLECTION = 'categories';
const COURSES_COLLECTION = 'courses';
const CACHE_TTL_MS = 12 * 60 * 1000;

let cacheByAdapter = new WeakMap();

function getAdapterCache(adapter) {
  let entry = cacheByAdapter.get(adapter);
  if (!entry) {
    entry = { data: {}, timestamps: {} };
    cacheByAdapter.set(adapter, entry);
  }
  return entry;
}

export function clearSpecialtiesCache(adapter = null) {
  if (adapter) {
    cacheByAdapter.delete(adapter);
    return;
  }
  cacheByAdapter = new WeakMap();
}

/**
 * Crea explícitamente el adaptador remoto de Firestore (nunca usado por defecto).
 */
export function createFirestoreSpecialtiesAdapter() {
  return {
    isLocalMemory: false,
    db,
    collection,
    getDocs,
    getDoc,
    doc,
    setDoc,
    updateDoc,
    deleteDoc,
    query,
    where,
    limit,
    writeBatch,
    serverTimestamp,
  };
}

async function ensureCategoryExists(categoryId, adapter, { requireActive = false } = {}) {
  if (!categoryId || typeof categoryId !== 'string') {
    throw new Error('La especialidad debe pertenecer a una categoría válida.');
  }
  const catRef = adapter.doc(adapter.db, CATEGORIES_COLLECTION, categoryId.trim());
  const catSnap = await adapter.getDoc(catRef);
  if (!catSnap.exists()) {
    throw new Error(`La categoría "${categoryId}" no existe.`);
  }
  const catData = catSnap.data();
  if (requireActive && catData.active !== true) {
    throw new Error(`La categoría "${catData.name || categoryId}" está inactiva y no admite nuevas asignaciones.`);
  }
  return { id: catSnap.id, ...catData };
}

export async function getSpecialties(
  activeOnly = false,
  categoryId = null,
  adapter = getLocalCatalogAdapter()
) {
  const cache = getAdapterCache(adapter);
  const cacheKey = `${Boolean(activeOnly)}_${categoryId || 'all'}`;
  const now = Date.now();

  if (
    cache.data[cacheKey] &&
    cache.timestamps[cacheKey] &&
    now - cache.timestamps[cacheKey] < CACHE_TTL_MS
  ) {
    return cache.data[cacheKey];
  }

  const colRef = adapter.collection(adapter.db, SPECIALTIES_COLLECTION);
  const constraints = [];
  if (activeOnly) {
    constraints.push(adapter.where('active', '==', true));
  }
  if (categoryId) {
    constraints.push(adapter.where('categoryId', '==', categoryId));
  }

  const q = constraints.length > 0 ? adapter.query(colRef, ...constraints) : colRef;
  const snap = await adapter.getDocs(q);
  const list = [];
  snap.forEach((docSnap) => {
    const data = docSnap.data();
    list.push({
      id: docSnap.id,
      slug: data.slug || docSnap.id,
      provisional: Boolean(data.provisional),
      ...data,
    });
  });

  const sorted = sortCatalogItems(list);
  cache.data[cacheKey] = sorted;
  cache.timestamps[cacheKey] = now;
  return sorted;
}

export async function getActiveSpecialties(categoryId = null, adapter = getLocalCatalogAdapter()) {
  return getSpecialties(true, categoryId, adapter);
}

export async function getSpecialtiesByCategory(
  categoryId,
  activeOnly = false,
  adapter = getLocalCatalogAdapter()
) {
  if (!categoryId) return [];
  return getSpecialties(activeOnly, categoryId, adapter);
}

export async function getSpecialtyById(id, adapter = getLocalCatalogAdapter()) {
  if (!id || typeof id !== 'string') return null;
  const docRef = adapter.doc(adapter.db, SPECIALTIES_COLLECTION, id.trim());
  const docSnap = await adapter.getDoc(docRef);
  if (!docSnap.exists()) return null;
  const data = docSnap.data();
  return {
    id: docSnap.id,
    slug: data.slug || docSnap.id,
    provisional: Boolean(data.provisional),
    ...data,
  };
}

async function ensureUniqueSpecialtyName(name, excludeId = null, adapter) {
  const targetNorm = normalizeText(name);
  if (!targetNorm) {
    throw new Error('El nombre de la especialidad no puede estar vacío.');
  }

  const snap = await adapter.getDocs(adapter.collection(adapter.db, SPECIALTIES_COLLECTION));
  let duplicateFound = false;
  snap.forEach((docSnap) => {
    if (excludeId && docSnap.id === excludeId) return;
    const existingNorm = normalizeText(docSnap.data()?.name);
    if (existingNorm === targetNorm) {
      duplicateFound = true;
    }
  });

  if (duplicateFound) {
    throw new Error(`Ya existe una especialidad con el nombre "${name.trim()}".`);
  }
}

export async function createSpecialty(specialtyData, adapter = getLocalCatalogAdapter()) {
  const { isValid, errors, normalized } = validateSpecialtyData(specialtyData, [], true);
  if (!isValid) {
    throw new Error(errors[0]);
  }

  await ensureCategoryExists(normalized.categoryId, adapter, { requireActive: true });

  const docRef = adapter.doc(adapter.db, SPECIALTIES_COLLECTION, normalized.id);
  const existing = await adapter.getDoc(docRef);
  if (existing.exists()) {
    throw new Error(`Ya existe una especialidad con el identificador "${normalized.id}".`);
  }

  await ensureUniqueSpecialtyName(normalized.name, null, adapter);

  const payload = {
    id: normalized.id,
    slug: normalized.slug,
    name: normalized.name,
    shortLabel: normalized.shortLabel,
    categoryId: normalized.categoryId,
    icon: normalized.icon,
    keywords: normalized.keywords,
    order: normalized.order,
    active: normalized.active,
    provisional: normalized.provisional,
    createdAt: adapter.serverTimestamp(),
    updatedAt: adapter.serverTimestamp(),
  };

  await adapter.setDoc(docRef, payload);
  clearSpecialtiesCache(adapter);
  return payload;
}

export async function updateSpecialty(id, specialtyData, adapter = getLocalCatalogAdapter()) {
  if (!id || typeof id !== 'string') {
    throw new Error('Se requiere el identificador de la especialidad.');
  }

  const docRef = adapter.doc(adapter.db, SPECIALTIES_COLLECTION, id);
  const existing = await adapter.getDoc(docRef);
  if (!existing.exists()) {
    throw new Error(`La especialidad "${id}" no existe.`);
  }

  const existingData = existing.data();
  if (
    (specialtyData.id && specialtyData.id !== id) ||
    (specialtyData.slug && specialtyData.slug !== (existingData.slug || id))
  ) {
    throw new Error('El identificador y el slug de una especialidad son inmutables.');
  }

  const mergedInput = {
    ...existingData,
    ...specialtyData,
    id,
    slug: existingData.slug || id,
    provisional: specialtyData.provisional !== undefined
      ? Boolean(specialtyData.provisional)
      : Boolean(existingData.provisional),
  };

  const { isValid, errors, normalized } = validateSpecialtyData(mergedInput, [], false);
  if (!isValid) {
    throw new Error(errors[0]);
  }

  const categoryChanged = normalized.categoryId !== existingData.categoryId;
  await ensureCategoryExists(normalized.categoryId, adapter, { requireActive: categoryChanged });
  await ensureUniqueSpecialtyName(normalized.name, id, adapter);

  const payload = {
    name: normalized.name,
    shortLabel: normalized.shortLabel,
    categoryId: normalized.categoryId,
    icon: normalized.icon,
    keywords: normalized.keywords,
    order: normalized.order,
    active: normalized.active,
    provisional: normalized.provisional,
    updatedAt: adapter.serverTimestamp(),
  };

  await adapter.updateDoc(docRef, payload);
  clearSpecialtiesCache(adapter);
  return {
    ...existingData,
    id,
    slug: existingData.slug || id,
    ...payload,
  };
}

export async function saveSpecialty(specialtyData, adapter = getLocalCatalogAdapter()) {
  if (specialtyData?.id) {
    const existing = await getSpecialtyById(specialtyData.id, adapter);
    if (existing) {
      return updateSpecialty(specialtyData.id, specialtyData, adapter);
    }
  }
  return createSpecialty(specialtyData, adapter);
}

export async function reassignSpecialtyCategory(
  id,
  newCategoryId,
  adapter = getLocalCatalogAdapter()
) {
  if (!id || typeof id !== 'string') {
    throw new Error('Se requiere el identificador de la especialidad.');
  }

  const existing = await getSpecialtyById(id, adapter);
  if (!existing) {
    throw new Error(`La especialidad "${id}" no existe.`);
  }

  await ensureCategoryExists(newCategoryId, adapter, { requireActive: true });

  const docRef = adapter.doc(adapter.db, SPECIALTIES_COLLECTION, id);
  await adapter.updateDoc(docRef, {
    categoryId: newCategoryId.trim(),
    updatedAt: adapter.serverTimestamp(),
  });
  clearSpecialtiesCache(adapter);
  return { ...existing, categoryId: newCategoryId.trim() };
}

export async function toggleSpecialtyStatus(id, nextActive, adapter = getLocalCatalogAdapter()) {
  if (!id) throw new Error('Se requiere el identificador de la especialidad.');
  const docRef = adapter.doc(adapter.db, SPECIALTIES_COLLECTION, id);
  const existing = await adapter.getDoc(docRef);
  if (!existing.exists()) {
    throw new Error(`La especialidad "${id}" no existe.`);
  }
  await adapter.updateDoc(docRef, {
    active: Boolean(nextActive),
    updatedAt: adapter.serverTimestamp(),
  });
  clearSpecialtiesCache(adapter);
  return Boolean(nextActive);
}

/**
 * Reordena especialidades validando existencia, ausencia de duplicados y órdenes únicos.
 * @param {string[]} orderedIds
 * @param {Object} [adapter]
 */
export async function reorderSpecialties(orderedIds = [], adapter = getLocalCatalogAdapter()) {
  const { isValid, error, cleanIds } = validateReorderIds(orderedIds);
  if (!isValid) {
    throw new Error(error);
  }

  for (const specId of cleanIds) {
    const docSnap = await adapter.getDoc(adapter.doc(adapter.db, SPECIALTIES_COLLECTION, specId));
    if (!docSnap.exists()) {
      throw new Error(`La especialidad "${specId}" no existe para reordenar.`);
    }
  }

  const allSnap = await adapter.getDocs(adapter.collection(adapter.db, SPECIALTIES_COLLECTION));
  const remaining = [];
  const includedSet = new Set(cleanIds);
  allSnap.forEach((docSnap) => {
    if (!includedSet.has(docSnap.id)) {
      remaining.push({ id: docSnap.id, ...docSnap.data() });
    }
  });
  const sortedRemaining = sortCatalogItems(remaining).map((item) => item.id);
  const finalOrderIds = [...cleanIds, ...sortedRemaining];

  const batch = adapter.writeBatch(adapter.db);
  finalOrderIds.forEach((specId, index) => {
    const docRef = adapter.doc(adapter.db, SPECIALTIES_COLLECTION, specId);
    batch.update(docRef, {
      order: index + 1,
      updatedAt: adapter.serverTimestamp(),
    });
  });

  await batch.commit();
  clearSpecialtiesCache(adapter);
  return true;
}

/**
 * Verifica si una especialidad tiene cursos vinculados por `specialtyId`,
 * por clave legacy no ambigua o por categoría legacy ambigua sin `specialtyId`.
 */
export async function validateSpecialtyDeletion(id, adapter = getLocalCatalogAdapter()) {
  if (!id) {
    return { canDelete: false, reason: 'Identificador inválido.', courseCount: 0 };
  }

  const coursesRef = adapter.collection(adapter.db, COURSES_COLLECTION);
  const directSnap = await adapter.getDocs(
    adapter.query(coursesRef, adapter.where('specialtyId', '==', id), adapter.limit(1))
  );

  if (!directSnap.empty) {
    return {
      canDelete: false,
      reason: 'No se puede eliminar la especialidad porque tiene cursos asociados.',
      courseCount: directSnap.size,
    };
  }

  const legacyKeys = getLegacyKeysForSpecialty(id);
  for (const key of legacyKeys) {
    const legacySnap = await adapter.getDocs(
      adapter.query(coursesRef, adapter.where('category', '==', key))
    );
    let hasUnmigratedCourse = false;
    legacySnap.forEach((docSnap) => {
      if (!docSnap.data()?.specialtyId) {
        hasUnmigratedCourse = true;
      }
    });
    if (hasUnmigratedCourse) {
      return {
        canDelete: false,
        reason: 'No se puede eliminar la especialidad porque existen cursos legacy vinculados a ella.',
        courseCount: 1,
      };
    }
  }

  // Bloqueo ante cursos legacy sin specialtyId en categorías ambiguas (administracion, estilismo)
  const spec = await getSpecialtyById(id, adapter);
  if (spec?.categoryId) {
    const ambiguousKeys = getAmbiguousLegacyKeysForCategory(spec.categoryId);
    for (const ambKey of ambiguousKeys) {
      const ambSnap = await adapter.getDocs(
        adapter.query(coursesRef, adapter.where('category', '==', ambKey))
      );
      let hasAmbiguousCourse = false;
      ambSnap.forEach((docSnap) => {
        if (!docSnap.data()?.specialtyId) {
          hasAmbiguousCourse = true;
        }
      });
      if (hasAmbiguousCourse) {
        return {
          canDelete: false,
          reason: 'No se puede eliminar la especialidad porque existen cursos legacy sin clasificar en una categoría ambigua.',
          courseCount: 1,
        };
      }
    }
  }

  return { canDelete: true, reason: null, courseCount: 0 };
}

export async function deleteSpecialty(id, adapter = getLocalCatalogAdapter()) {
  const check = await validateSpecialtyDeletion(id, adapter);
  if (!check.canDelete) {
    throw new Error(check.reason);
  }

  const docRef = adapter.doc(adapter.db, SPECIALTIES_COLLECTION, id);
  await adapter.deleteDoc(docRef);
  clearSpecialtiesCache(adapter);
  return true;
}
